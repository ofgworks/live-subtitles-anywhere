import { sendToBackground, type WordReply } from "./messages";
import { addVocab, type LearnSettings } from "./settings";
import { isEditing, lineEl, overlayMessage, translateOnDevice, translationRequest, type CaptionLines } from "./overlay";
import type { LineKind, StyleSettings } from "./style";

type WordResult = Extract<WordReply, { translation: string }>;
type Anchor = HTMLElement | Range;
type Languages = { source?: string; target: string };

declare global {
  interface Window {
    __liveSubsWordCache?: Map<string, Promise<WordResult | undefined>>;
  }
}

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;

export function* wordParts(text: string): Iterable<[text: string, isWord: boolean]> {
  if (segmenter) {
    for (const part of segmenter.segment(text)) yield [part.segment, part.isWordLike ?? false];
    return;
  }
  let end = 0;
  for (const match of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{M}\p{N}]+)*/gu)) {
    if (match.index > end) yield [text.slice(end, match.index), false];
    yield [match[0], true];
    end = match.index + match[0].length;
  }
  if (end < text.length) yield [text.slice(end), false];
}

export function wordLanguages(translated: boolean, target: string, source: string, detectSource = false): Languages {
  const translationLanguage = target && target !== "none" ? target : "tr";
  const originalLanguage = source && source !== "auto" ? source : undefined;
  return translated
    ? { source: translationLanguage, target: originalLanguage ?? "en" }
    : { source: detectSource ? undefined : originalLanguage, target: translationLanguage };
}

export function hoverPauseAction(
  hovering: boolean, enabled: boolean, video: { paused: boolean; ended: boolean; isConnected: boolean }, ownsPause: boolean
): "pause" | "resume" | null {
  if (video.ended || !video.isConnected) return null;
  if (hovering && enabled && !video.paused) return "pause";
  if ((!hovering || !enabled) && ownsPause && video.paused) return "resume";
  return null;
}

export function bubblePosition(
  anchor: Pick<DOMRect, "left" | "width">, caption: Pick<DOMRect, "top" | "bottom">,
  width: number, height: number, viewportWidth: number, viewportHeight: number
): { left: number; top: number } {
  const left = Math.max(4, Math.min(anchor.left + (anchor.width - width) / 2, viewportWidth - width - 4));
  const above = caption.top - height;
  const below = caption.bottom;
  const preferAbove = above >= 4 || caption.top >= viewportHeight - caption.bottom;
  const top = Math.max(4, Math.min(preferAbove ? above : below, viewportHeight - height - 4));
  return { left, top };
}

async function lookup(word: string, context: string, languages: Languages, translator: LearnSettings["translator"]) {
  const { source, target } = languages;
  const cache = window.__liveSubsWordCache ??= new Map();
  const key = JSON.stringify([source, target, translator, context, word]);
  const hit = cache.get(key);
  if (hit) return hit;
  const request = (async () => {
    const [local] = await translateOnDevice([word], target, translator, source) ?? [];
    if (local?.trim()) return { translation: local, alts: [] };
    const res = await translationRequest(() => sendToBackground<WordReply>({ type: "word-translate", word, context, lang: target }), 8000);
    return res && "translation" in res && res.translation ? res : undefined;
  })().catch(() => undefined);
  cache.set(key, request);
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  const result = await request;
  if (!result && cache.get(key) === request) cache.delete(key);
  return result;
}

const MAX_HOVER_HOLD = 3000;
const PANEL_CLOSE_DELAY = 350;

export function createWordPop(box: HTMLElement, getVideo: () => HTMLVideoElement | null) {
  const captions = document.createElement("div");
  const lines = new WeakMap<HTMLElement, Languages>();
  const words = new WeakSet<HTMLElement>();
  box.prepend(captions);

  let currentKey = "", optionsKey = "", timer = 0, closeTimer = 0, requestId = 0, heldUntil = 0;
  let panel: HTMLElement | null = null, anchor: Anchor | null = null;
  let bridge: HTMLElement | null = null;
  let selecting = false, hovered = false;
  let paused: HTMLVideoElement | null = null;
  let hoverPause = false, translator: LearnSettings["translator"] = "google";

  function stopLookup() {
    window.clearTimeout(timer);
    timer = 0;
    requestId++;
  }

  function cancelPanelClose() {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
  }

  function holdPanelOpen() {
    cancelPanelClose();
    hovered = true;
  }

  function closePanel() {
    if (closeTimer) {
      cancelPanelClose();
      releaseVideo();
    }
    stopLookup();
    panel?.remove();
    bridge?.remove();
    panel = null;
    bridge = null;
    anchor = null;
  }

  function forgetPause() {
    paused?.removeEventListener("play", forgetPause);
    paused = null;
  }

  function releaseVideo() {
    const video = paused;
    forgetPause();
    if (video && hoverPauseAction(false, hoverPause, video, true) === "resume") void video.play().catch(() => {});
  }

  function clear() {
    closePanel();
    releaseVideo();
    selecting = hovered = hoverPause = false;
    heldUntil = 0;
    captions.replaceChildren();
    currentKey = optionsKey = "";
  }

  function tagged(node: EventTarget | Node | null, tags: Pick<WeakSet<HTMLElement>, "has">): HTMLElement | null {
    let el = node instanceof HTMLElement ? node : node instanceof Node ? node.parentElement : null;
    while (el && el !== captions && captions.contains(el)) {
      if (tags.has(el)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function position() {
    if (!panel || !anchor || !bridge) return;
    const rect = box.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const bounds = panel.getBoundingClientRect();
    const scaleX = rect.width / box.offsetWidth || 1;
    const scaleY = rect.height / box.offsetHeight || 1;
    const word = anchor.getBoundingClientRect();
    const { left, top } = bubblePosition(word, rect, bounds.width, bounds.height, innerWidth, innerHeight);
    panel.style.left = (left - rect.left) / scaleX + "px";
    panel.style.top = (top - rect.top) / scaleY + "px";
    const above = top + bounds.height <= word.top;
    bridge.hidden = !above && top < word.bottom;
    if (bridge.hidden) return;
    const right = left + bounds.width;
    const bridgeLeft = Math.min(left, word.left);
    const bridgeWidth = Math.max(right, word.right) - bridgeLeft;
    const bridgeTop = (above ? top + bounds.height : word.bottom) - 1;
    const bridgeBottom = (above ? word.top : top) + 1;
    const edge = (x: number) => 100 * (x - bridgeLeft) / bridgeWidth + "%";
    const [topLeft, topRight, bottomLeft, bottomRight] = above
      ? [left, right, word.left, word.right] : [word.left, word.right, left, right];
    bridge.style.left = (bridgeLeft - rect.left) / scaleX + "px";
    bridge.style.top = (bridgeTop - rect.top) / scaleY + "px";
    bridge.style.width = bridgeWidth / scaleX + "px";
    bridge.style.height = (bridgeBottom - bridgeTop) / scaleY + "px";
    bridge.style.clipPath = "polygon(" + edge(topLeft) + " 0%, " + edge(topRight) + " 0%, "
      + edge(bottomRight) + " 100%, " + edge(bottomLeft) + " 100%)";
  }

  async function show(word: string, context: string, languages: Languages, at: Anchor) {
    closePanel();
    const id = ++requestId;
    const time = getVideo()?.currentTime ?? 0;
    const url = location.href;
    const bubble = document.createElement("div");
    bubble.style.cssText = "position:absolute; z-index:2; pointer-events:auto; overscroll-behavior:contain; overflow:auto;"
      + "width:max-content; max-width:min(290px, calc(100vw - 8px)); max-height:calc(100vh - 8px); box-sizing:border-box;"
      + "padding:10px 12px; border:1px solid #dcdcd6; border-radius:8px; background:#fff;"
      + "color:#111; font:14px/1.4 \"Space Grotesk Variable\",\"Space Grotesk\",system-ui,sans-serif; overflow-wrap:anywhere;"
      + "box-shadow:0 10px 30px #0000004d; text-align:start;";
    const addText = (text: string, bold = false) => {
      const el = document.createElement("div");
      el.dir = "auto";
      if (bold) el.style.fontWeight = "700";
      else el.style.color = "#6a6a66";
      el.textContent = text;
      bubble.append(el);
      return el;
    };
    addText(word, true);
    const translation = addText(overlayMessage("wordTranslating", "Translating…"));
    translation.setAttribute("aria-live", "polite");
    bubble.addEventListener("pointerenter", holdPanelOpen);
    // Capture only the area between the hovered word and the bubble.
    bridge = document.createElement("div");
    bridge.style.cssText = "position:absolute; z-index:1; pointer-events:auto;";
    bridge.addEventListener("pointerenter", holdPanelOpen);
    box.append(bridge, bubble);
    panel = bubble;
    anchor = at;
    position();

    const result = await lookup(word, context, languages, translator);
    if (id !== requestId || panel !== bubble) return;
    if (!result) {
      translation.textContent = overlayMessage("wordFailed", "Translation unavailable");
      position();
      return;
    }
    translation.textContent = result.translation;
    if (result.alts.length) addText(result.alts.slice(0, 3).join(" · "));
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = overlayMessage("wordSave", "Save ★");
    save.style.cssText = "display:block; margin-top:6px; padding:5px 10px; border:0; border-radius:5px;"
      + "color:#fff; background:#111; cursor:pointer; font:700 12px/1.5 \"Space Grotesk Variable\",\"Space Grotesk\",system-ui,sans-serif;";
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        await addVocab({ word, translation: result.translation, lang: languages.target, context, url, time, added: Date.now() });
        save.textContent = overlayMessage("wordSaved", "Saved ✓");
        save.style.background = "#0a7c66";
        save.style.color = "#fff";
      } catch {
        save.textContent = overlayMessage("wordSaveFailed", "Try again");
        save.disabled = false;
      }
      position();
    });
    bubble.append(save);
    position();
  }

  captions.addEventListener("pointerenter", () => {
    holdPanelOpen();
    const video = getVideo();
    if (!video || hoverPauseAction(true, hoverPause, video, false) !== "pause") return;
    paused = video;
    video.addEventListener("play", forgetPause, { once: true });
    video.pause();
  });
  box.addEventListener("pointerleave", () => {
    hovered = false;
    if (panel && !selecting) {
      // The video can receive pointer events in the gap between the caption and the bubble.
      cancelPanelClose();
      closeTimer = window.setTimeout(() => {
        heldUntil = 0;
        closePanel();
      }, PANEL_CLOSE_DELAY);
      return;
    }
    heldUntil = 0;
    if (!selecting) closePanel();
    releaseVideo();
  });
  captions.addEventListener("pointerover", (event) => {
    const word = tagged(event.target, words);
    const line = tagged(word, lines);
    const languages = line && lines.get(line);
    if (!word || !line || !languages || selecting || anchor === word) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void show(word.textContent ?? "", line.textContent ?? "", languages, word), 250);
  });
  captions.addEventListener("pointerout", (event) => {
    if (tagged(event.target, words) === tagged(event.relatedTarget, words)) return;
    window.clearTimeout(timer);
    timer = 0;
  });
  box.addEventListener("pointerdown", (event) => {
    if (event.target === bridge || panel?.contains(event.target as Node)) {
      event.stopPropagation();
      return;
    }
    if (event.button !== 0 || !tagged(event.target, lines)) return;
    closePanel();
    selecting = true;
    event.stopPropagation();
  });
  box.addEventListener("click", (event) => event.stopPropagation());
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || (!panel && !timer) || isEditing(event)) return;
    closePanel();
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("pointerup", () => {
    if (!selecting) return;
    selecting = false;
    const root = box.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
    const selection = root.getSelection?.() ?? document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const line = tagged(range.startContainer, lines);
    const languages = line && lines.get(line);
    if (!line || !languages || tagged(range.endContainer, lines) !== line) return;
    const phrase = selection.toString().trim();
    if ([...wordParts(phrase)].filter(([, isWord]) => isWord).length > 1) {
      void show(phrase, line.textContent ?? "", languages, range.cloneRange());
    }
  }, true);
  window.addEventListener("pointercancel", () => { selecting = false; }, true);

  // Keep the hovered words and their anchor stable as new cues arrive.
  function render(cues: CaptionLines[], style: StyleSettings, learn: LearnSettings, target: string, source: string,
    now: number, detectSource = false) {
    const { hoverTranslate } = learn;
    const options = JSON.stringify([style, learn.displayMode, hoverTranslate, learn.hoverPause, learn.translator, target, source]);
    const nextKey = JSON.stringify(cues);
    if (nextKey === currentKey && options === optionsKey) { heldUntil = 0; return true; }
    if (options === optionsKey && (hovered || panel || selecting)) {
      heldUntil ||= now + MAX_HOVER_HOLD;
      if (now < heldUntil) return false;
    }
    heldUntil = 0;
    closePanel();
    selecting = false;
    currentKey = nextKey;
    optionsKey = options;
    hoverPause = hoverTranslate && learn.hoverPause && cues.length > 0;
    if (!hoverPause) releaseVideo();
    translator = learn.translator;

    function makeLine(text: string, kind: LineKind, languages?: Languages) {
      const wrap = lineEl(text, kind, style);
      const span = wrap.firstElementChild as HTMLElement;
      if (!hoverTranslate || !languages) return wrap;
      span.style.pointerEvents = "auto";
      span.style.userSelect = "text";
      lines.set(span, languages);
      span.replaceChildren();
      for (const [part, isWord] of wordParts(text)) {
        if (!isWord) { span.append(part); continue; }
        const word = document.createElement("span");
        word.style.cursor = "help";
        word.style.borderRadius = "3px";
        word.addEventListener("pointerenter", () => { word.style.background = "#19d3a7"; word.style.color = "#00261d"; });
        word.addEventListener("pointerleave", () => { word.style.background = ""; word.style.color = ""; });
        word.textContent = part;
        words.add(word);
        span.append(word);
      }
      return wrap;
    }

    const forward = wordLanguages(false, target, source, detectSource);
    const reverse = wordLanguages(true, target, source);
    captions.replaceChildren(...cues.flatMap(({ main, original, mainIsTranslation }) => original
      ? [makeLine(main, "main"), makeLine(original, "original", forward)]
      : [makeLine(main, "main", mainIsTranslation ? reverse : forward)]));
    return true;
  }

  return { clear, position, render, holdsVideo: (video: HTMLVideoElement) => paused === video };
}
