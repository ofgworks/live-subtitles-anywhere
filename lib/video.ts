// Finds the main visible video in a document, including players in open shadow roots.
export function fullscreenElement(doc = document): Element | null {
  let element = doc.fullscreenElement ?? (doc as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ?? null;
  while (element?.shadowRoot?.fullscreenElement) element = element.shadowRoot.fullscreenElement;
  return element;
}

function containsAcrossShadow(parent: Element, node: Element): boolean {
  for (let el: Element | null = node; el;) {
    if (parent.contains(el)) return true;
    const root = el.getRootNode();
    el = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
}

function* videos(root: Document | ShadowRoot): Iterable<HTMLVideoElement> {
  yield* root.querySelectorAll("video");
  const walker = root.ownerDocument?.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    ?? (root as Document).createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const shadow = (node as Element).shadowRoot;
    if (shadow) yield* videos(shadow);
  }
}

export function visibleVideoArea(rect: Pick<DOMRect, "left" | "top" | "right" | "bottom">, viewportWidth: number, viewportHeight: number): number {
  return Math.max(0, Math.min(rect.right, viewportWidth) - Math.max(0, rect.left))
    * Math.max(0, Math.min(rect.bottom, viewportHeight) - Math.max(0, rect.top));
}

export function videoPriority(area: number, playing: boolean, audible: boolean): number {
  return area * (playing ? audible ? 2 : 1.5 : 1);
}

export function findMainVideo(
  doc: Document = document, preferred: HTMLVideoElement | null = null, hoverPaused = false
): HTMLVideoElement | null {
  const view = doc.defaultView;
  if (!view) return null;
  const fullscreen = fullscreenElement(doc);
  if (fullscreen instanceof HTMLVideoElement) return fullscreen;
  let best: HTMLVideoElement | null = null, bestScore = 0;
  for (const video of videos(doc)) {
    if (fullscreen && !containsAcrossShadow(fullscreen, video)) continue;
    const area = visibleVideoArea(video.getBoundingClientRect(), view.innerWidth, view.innerHeight);
    if (!area || !video.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const playing = (!video.paused || (video === preferred && hoverPaused)) && !video.ended;
    const score = videoPriority(area, playing, !video.muted && video.volume > 0) * (video === preferred ? 1.1 : 1);
    if (score > bestScore) { best = video; bestScore = score; }
  }
  return best;
}

export function watchVideoChanges(refresh: () => void): void {
  for (const event of ["play", "pause", "emptied", "loadedmetadata", "fullscreenchange", "webkitfullscreenchange"]) {
    document.addEventListener(event, refresh, true);
  }
  const observer = new MutationObserver((records) => {
    if (records.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some((node) =>
      node instanceof Element && (node.matches("video") || node.querySelector("video") || node.shadowRoot)))) refresh();
  });
  observer.observe(document, { childList: true, subtree: true });
}

// Media source and element identity distinguish SPA swaps even when durations match.
export function createVideoKey() {
  const identities = new WeakMap<object, number>();
  let next = 0;
  function id(value: object) {
    let key = identities.get(value);
    if (key === undefined) { key = ++next; identities.set(value, key); }
    return key;
  }
  return (video: HTMLVideoElement): string => {
    const url = new URL(location.href);
    for (const p of ["t", "start", "time_continue"]) url.searchParams.delete(p);
    url.hash = "";
    const source = video.srcObject ? id(video.srcObject) : video.currentSrc || video.src;
    return JSON.stringify([url.href, id(video), source]);
  };
}
