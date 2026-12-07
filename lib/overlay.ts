// Shared caption rendering, shortcuts and translation for live and file modes.
import { browser } from "wxt/browser";
import { sendToBackground, type TranslateReply } from "./messages";
import { getLearn, getStyle, setStyle, type DisplayMode, type Mode, type Translator } from "./settings";
import * as S from "./style";
import type { LineKind, StyleSettings } from "./style";
import { browserTranslateBatch } from "./translate-browser";
import { fullscreenElement } from "./video";

export type Rect = Pick<DOMRect, "left" | "width" | "bottom" | "height">;

export interface CaptionLines {
  main: string;
  original: string | null;
  mainIsTranslation: boolean;
}

export function showsTranslation(mode: DisplayMode, target: string): boolean {
  return !!target && target !== "none" && mode !== "original";
}

export function captionLines(source: string, translation: string | undefined, mode: DisplayMode, target: string): CaptionLines {
  if (!showsTranslation(mode, target) || !translation?.trim() || translation === source) {
    return { main: source, original: null, mainIsTranslation: false };
  }
  return { main: translation, original: mode === "both" ? source : null, mainIsTranslation: true };
}

export function overlayMessage(key: string, fallback: string, substitutions?: string[]): string {
  const i18n: { getMessage(name: string, substitutions?: string[]): string } = browser.i18n;
  return i18n.getMessage(key, substitutions) || fallback;
}

export function isEditing(event: KeyboardEvent): boolean {
  const focused: Element[] = [];
  for (let el = document.activeElement; el; el = el.shadowRoot?.activeElement ?? null) focused.push(el);
  return [...event.composedPath(), ...focused].some((el) =>
    el instanceof HTMLElement && (el.isContentEditable || el.matches("input, textarea, select, [role=textbox]")));
}

interface ShortcutHandler {
  active: () => boolean;
  notify: (text: string) => void;
  visibility: { isHidden: () => boolean; setHidden: (hidden: boolean) => void };
}
declare global {
  interface Window {
    __liveSubsDisplayHandlers?: ShortcutHandler[];
  }
}

// Both content scripts run in the extension's isolated world and register one keyboard listener per frame.
export function onDisplayShortcut(
  active: () => boolean, notify: (text: string) => void, visibility?: ShortcutHandler["visibility"]
): () => boolean {
  let hidden = false;
  const localVisibility = visibility ?? { isHidden: () => hidden, setHidden: (next: boolean) => { hidden = next; } };
  const handlers = window.__liveSubsDisplayHandlers ??= [];
  handlers.push({ active, notify, visibility: localVisibility });
  if (handlers.length > 1) return localVisibility.isHidden;
  const next: Record<DisplayMode, DisplayMode> = { both: "original", original: "translated", translated: "both" };
  const labels: Record<DisplayMode, [string, string]> = {
    both: ["modeBoth", "Original and translation"],
    original: ["modeOriginal", "Original only"],
    translated: ["modeTranslated", "Translation only"]
  };
  let update = Promise.resolve();
  window.addEventListener("keydown", (event) => {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || isEditing(event)) return;
    const key = event.key.toLowerCase();
    const toggle = event.code === "KeyS" || key === "s";
    if (!toggle && event.code !== "KeyD" && key !== "d") return;
    const activeHandlers = handlers.filter((entry) => entry.active());
    const handler = activeHandlers[0];
    if (!handler) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (toggle) {
      const hide = !handler.visibility.isHidden();
      for (const entry of activeHandlers) entry.visibility.setHidden(hide);
      handler.notify(hide ? overlayMessage("subsHidden", "Subtitles hidden") : overlayMessage("subsShown", "Subtitles shown"));
      return;
    }
    update = update.then(async () => {
      const displayMode = next[(await getLearn()).displayMode];
      await browser.storage.local.set({ displayMode });
      handler.notify(overlayMessage(...labels[displayMode]));
    }).catch(() => {});
  }, true);
  return localVisibility.isHidden;
}

export function createOverlay() {
  const host = document.createElement("div");
  host.dataset.liveSubtitles = "";
  const hostStyles = {
    all: "initial", position: "fixed", inset: "0", width: "auto", height: "auto",
    display: "block", "z-index": "2147483647", "pointer-events": "none", direction: "ltr"
  };
  for (const [property, value] of Object.entries(hostStyles)) host.style.setProperty(property, value, "important");
  const root = host.attachShadow({ mode: "open" });
  const box = document.createElement("div");
  Object.assign(box.style, {
    position: "absolute", left: "50%", bottom: "10%", transform: "translateX(-50%)",
    width: "max-content", pointerEvents: "none", textAlign: "center", display: "none", lineHeight: "1.35"
  });
  root.append(box);

  function mount(fullscreen = fullscreenElement()) {
    const parent = fullscreen && fullscreen.localName !== "video" ? fullscreen : document.documentElement;
    if (host.parentNode !== parent) parent.append(host);
  }
  return { host, root, box, mount };
}

export function lineEl(text: string, kind: LineKind, settings: Partial<StyleSettings>, color?: string): HTMLDivElement {
  const wrap = document.createElement("div");
  const span = document.createElement("span");
  span.textContent = text;
  span.dir = "auto";
  Object.assign(span.style, S.lineStyle(settings, kind, color));
  wrap.append(span);
  return wrap;
}

export function placeBox(box: HTMLElement, host: HTMLElement, rect: Rect, settings: StyleSettings, fontSize: number): void {
  const bounds = host.getBoundingClientRect();
  const scaleX = bounds.width / host.offsetWidth || 1;
  const scaleY = bounds.height / host.offsetHeight || 1;
  const left = Math.max(bounds.left, rect.left);
  const right = Math.min(bounds.right, rect.left + rect.width);
  if (right <= left || rect.bottom <= bounds.top || rect.bottom - rect.height >= bounds.bottom) {
    box.style.visibility = "hidden";
    return;
  }
  box.style.visibility = "visible";
  box.style.fontSize = fontSize + "px";
  box.style.left = ((left + right) / 2 - bounds.left) / scaleX + "px";
  box.style.maxWidth = Math.max(0, Math.min(right - left - 8, rect.width * settings.width / 100) / scaleX) + "px";
  const bottom = (bounds.bottom - rect.bottom + rect.height * settings.position / 100) / scaleY;
  box.style.bottom = Math.max(4, Math.min(bottom, host.offsetHeight - box.offsetHeight - 4)) + "px";
}

// A grip beside the subtitle leaves words selectable and the rest of the player clickable.
export function addDragGrip(
  box: HTMLElement, mode: Mode, getRect: () => Rect | null, getStyleNow: () => StyleSettings,
  move: (position: number) => void
): HTMLButtonElement {
  const grip = document.createElement("button");
  grip.type = "button";
  grip.textContent = "⠿";
  grip.title = overlayMessage("subtitleDrag", "Move subtitles up or down");
  grip.setAttribute("aria-label", grip.title);
  grip.style.cssText = "position:absolute; inset-block-start:50%; inset-inline-end:0; transform:translate(50%,-50%);"
    + "padding:0 4px; border:1px solid #333634; border-radius:5px; background:#171818; color:#f1f1ee;"
    + "font:16px/20px system-ui; cursor:ns-resize; touch-action:none; pointer-events:auto;";
  box.append(grip);
  let drag: { pointer: number; y: number; position: number; height: number } | null = null;

  function save() {
    const { position } = getStyleNow();
    void getStyle(mode).then((latest) => setStyle(mode, { ...latest, position })).catch(() => {});
  }

  grip.addEventListener("pointerdown", (event) => {
    const rect = getRect();
    if (event.button !== 0 || !event.isPrimary || !rect?.height) return;
    drag = { pointer: event.pointerId, y: event.clientY, position: getStyleNow().position, height: rect.height };
    grip.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  });
  grip.addEventListener("pointermove", (event) => {
    if (drag?.pointer !== event.pointerId) return;
    move(S.dragPosition(drag.position, event.clientY - drag.y, drag.height));
    event.stopPropagation();
  });
  grip.addEventListener("lostpointercapture", (event) => {
    if (drag?.pointer !== event.pointerId) return;
    const start = drag.position;
    drag = null;
    if (getStyleNow().position !== start) save();
  });
  grip.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    move(S.dragPosition(getStyleNow().position, event.key === "ArrowUp" ? -1 : 1, 100));
    save();
    event.preventDefault();
    event.stopPropagation();
  });
  grip.addEventListener("click", (event) => event.stopPropagation());
  return grip;
}

// Chrome's native video controls own the fullscreen surface when <video> itself is fullscreen.
export function createNativeCaptions(mode: Mode) {
  const tracks = new WeakMap<HTMLVideoElement, TextTrack>();
  let video: HTMLVideoElement | null = null;
  let cue: VTTCue | null = null;
  let text = "";
  let css = "";
  let sheetRoot: Document | ShadowRoot | null = null;
  let sheet: CSSStyleSheet | null = null;

  function clear() {
    const track = video && tracks.get(video);
    if (track) {
      if (cue) { try { track.removeCue(cue); } catch {} }
      track.mode = "disabled";
    }
    if (sheetRoot && sheet) sheetRoot.adoptedStyleSheets = sheetRoot.adoptedStyleSheets.filter((entry) => entry !== sheet);
    video = null;
    cue = null;
    text = "";
    sheetRoot = null;
  }

  function set(target: HTMLVideoElement, lines: CaptionLines[], status: string, style: StyleSettings) {
    const format = (value: string, kind: string) => "<c." + kind + ">"
      + value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</c>";
    const parts = lines.flatMap(({ main, original }) => [
      format(main, "live-subs-main"), ...(original ? [format(original, "live-subs-original")] : [])
    ]);
    if (status) parts.push(format(status, "live-subs-main"));
    const next = parts.join("\n");
    if (!next) { clear(); return; }
    if (video !== target) clear();
    const root = target.getRootNode() as Document | ShadowRoot;
    sheet ??= new CSSStyleSheet();
    if (sheetRoot !== root) {
      if (sheetRoot) sheetRoot.adoptedStyleSheets = sheetRoot.adoptedStyleSheets.filter((entry) => entry !== sheet);
      sheetRoot = root;
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }
    const nextCss = S.cueCss(style);
    if (css !== nextCss) { sheet.replaceSync(nextCss); css = nextCss; }
    let track = tracks.get(target);
    if (!track) {
      track = target.addTextTrack("subtitles", "Subtitles (" + mode + ")", "");
      tracks.set(target, track);
    }
    video = target;
    if (!cue || text !== next) {
      if (cue) { try { track.removeCue(cue); } catch {} }
      // Keep the cue active until we replace it. VTTCue requires finite timestamps.
      cue = new VTTCue(0, 1e9, next);
      text = next;
      track.addCue(cue);
    }
    const line = 100 - Math.min(S.MAX_POSITION, Math.max(0, style.position));
    const width = Math.max(10, Math.min(100, style.width));
    if (cue.snapToLines) cue.snapToLines = false;
    if (cue.lineAlign !== "end") cue.lineAlign = "end";
    if (cue.line !== line) cue.line = line;
    if (cue.size !== width) cue.size = width;
    if (track.mode !== "showing") track.mode = "showing";
  }
  return { set, clear };
}

export async function translationRequest<T>(request: () => Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request(),
      new Promise<undefined>((resolve) => { timeout = setTimeout(() => resolve(undefined), timeoutMs); })
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

export function translateOnDevice(texts: string[], target: string, translator: Translator, source?: string): Promise<string[] | undefined> {
  if (translator !== "auto" && translator !== "browser") return Promise.resolve(undefined);
  return translationRequest(() => browserTranslateBatch(texts, target, source && source !== "auto" ? source : undefined), 1800);
}

export async function translateCaptions(texts: string[], target: string, translator: Translator, source?: string): Promise<(string | undefined)[]> {
  const local = await translateOnDevice(texts, target, translator, source);
  const result = texts.map((_, i) => local?.[i]?.trim() ? local[i] : undefined);
  const missing = texts.map((_, i) => i).filter((i) => result[i] === undefined);
  if (missing.length) {
    const reply = await translationRequest(() => sendToBackground<TranslateReply>({
      type: "translate-batch", lang: target, texts: missing.map((i) => texts[i]!)
    }), 12_000);
    if (reply && "texts" in reply) missing.forEach((index, i) => {
      if (reply.texts[i]?.trim()) result[index] = reply.texts[i];
    });
  }
  return result;
}

export function retryDelay(previousFailures: number): number {
  return Math.min(30, 2 ** previousFailures) * 1000;
}

export class CaptionRetry<Key> {
  busy = false;
  private readonly failures = new Map<Key, { count: number; retryAt: number }>();

  ready(key: Key, now: number): boolean {
    return (this.failures.get(key)?.retryAt ?? -Infinity) <= now;
  }

  record(key: Key, translated: boolean, now: number): void {
    if (translated) { this.failures.delete(key); return; }
    const previous = this.failures.get(key)?.count ?? 0;
    this.failures.set(key, { count: previous + 1, retryAt: now + retryDelay(previous) });
  }
}
