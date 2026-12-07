import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import * as S from "@/lib/style";
import type { StyleSettings } from "@/lib/style";
import * as P from "@/lib/subparse";
import { LEARN_DEFAULTS, LIVE_DEFAULTS, getLearn, getStyle, onLearnChanged, onStyleChanged } from "@/lib/settings";
import {
  addDragGrip, CaptionRetry, captionLines, createNativeCaptions, createOverlay, isEditing, lineEl, onDisplayShortcut,
  overlayMessage, placeBox, showsTranslation, translateCaptions, type CaptionLines
} from "@/lib/overlay";
import { createWordPop } from "@/lib/wordpop";
import { sendToBackground, type LoadReply, type PlayerTime, type SubfileTabMessage } from "@/lib/messages";
import { toBase64 } from "@/lib/bytes";
import { createVideoKey, findMainVideo, fullscreenElement, watchVideoChanges } from "@/lib/video";

declare global {
  interface Window { __liveSubsFileLoaded?: boolean }
}

// The background keeps the loaded file and sends it to every injected frame.
export default defineContentScript({
  registration: "runtime",
  main() {
    if (window.__liveSubsFileLoaded) return;
    window.__liveSubsFileLoaded = true;

    let cues: P.Cue[] = [], offset = 0, hidden = false;
    let style: StyleSettings = { ...S.DEFAULTS };
    let target = LIVE_DEFAULTS.targetLang, source = LIVE_DEFAULTS.sourceLang;
    let learn = LEARN_DEFAULTS, settingsReady = false;
    let video: HTMLVideoElement | null = null, lastPick = -Infinity, raf = 0;
    let videoIdentity = "", lastPresentation = "", toast = "", toastUntil = 0, lastHidden = false;
    const videoKey = createVideoKey();
    const tr = new Map<number, string>();
    let retry = new CaptionRetry<number>();
    const { host, box, mount } = createOverlay();
    host.id = "live-subs-file-overlay";
    const wordPop = createWordPop(box, () => video);
    const native = createNativeCaptions("file");
    const status = document.createElement("div");
    const grip = addDragGrip(box, "file", () => video?.getBoundingClientRect() ?? null,
      () => style, (position) => { style = { ...style, position }; });
    box.append(status);

    void getStyle("file").then((s) => { style = s; }).catch(() => {});
    onStyleChanged("file", (s) => { style = s; });
    void Promise.all([browser.storage.local.get<{ targetLang: string; sourceLang: string }>({ targetLang: target, sourceLang: source }), getLearn()])
      .then(([s, initialLearn]) => { target = s.targetLang; source = s.sourceLang; learn = initialLearn; })
      .catch(() => {}).finally(() => { settingsReady = true; });
    onLearnChanged((s) => {
      if (s.translator !== learn.translator) resetTranslations();
      learn = s;
    });
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.sourceLang) source = (changes.sourceLang.newValue as string | undefined) ?? LIVE_DEFAULTS.sourceLang;
      if (changes.targetLang) {
        target = (changes.targetLang.newValue as string | undefined) ?? LIVE_DEFAULTS.targetLang;
        resetTranslations();
      }
    });
    onDisplayShortcut(
      () => !!cues.length && (!!video || window.top === window), flash,
      { isHidden: () => hidden, setHidden: (next) => { hidden = next; } }
    );

    function resetTranslations() {
      tr.clear();
      retry = new CaptionRetry();
    }

    browser.runtime.onMessage.addListener((msg: SubfileTabMessage, _sender, sendResponse) => {
      switch (msg.type) {
        case "subfile-cues":
          wordPop.clear();
          cues = msg.cues; offset = msg.offset; hidden = msg.hidden;
          resetTranslations();
          lastPick = -Infinity;
          startLoop();
          break;
        case "subfile-offset":
          offset = msg.offset;
          if (video) flash(delayText(offset));
          break;
        case "subfile-hidden":
          hidden = msg.hidden;
          break;
        case "subfile-sync-now": {
          const cue = cues[msg.index];
          pickVideoIfNeeded(performance.now());
          if (video && cue) setOffset(video.currentTime - cue.start);
          break;
        }
        case "subfile-time-query":
          if (!cues.length) return false;
          pickVideoIfNeeded(performance.now());
          if (video) sendResponse({ t: video.currentTime, paused: video.paused } satisfies PlayerTime);
          break;
        case "subfile-close":
          clearSubtitles();
          break;
      }
      return false;
    });

    function setOffset(value: number) {
      offset = Math.round(value * 100) / 100;
      sendToBackground({ type: "subfile-offset", offset }).catch(() => {});
    }

    function delayText(value: number) {
      if (Math.abs(value) < 0.05) return overlayMessage("fileDelayOriginal", "Delay 0.0s (original timing)");
      const seconds = Math.abs(value).toFixed(1);
      return value > 0
        ? overlayMessage("fileDelayLater", "Delay +" + seconds + "s (subtitles later)", [seconds])
        : overlayMessage("fileDelayEarlier", "Delay −" + seconds + "s (subtitles earlier)", [seconds]);
    }

    function flash(text: string, duration = 1500) {
      toast = text;
      toastUntil = performance.now() + duration;
      startLoop();
    }

    // G = earlier, H = later. Shift increases the step to one second.
    window.addEventListener("keydown", (event) => {
      if (!cues.length || event.ctrlKey || event.altKey || event.metaKey || isEditing(event)) return;
      const key = event.key.toLowerCase();
      if (key !== "g" && key !== "h") return;
      if (!video && window.top !== window) return;
      event.preventDefault();
      event.stopPropagation();
      setOffset(offset + (key === "g" ? -1 : 1) * (event.shiftKey ? 1 : 0.1));
    }, true);

    const SUB_EXT = /\.(srt|vtt|ass|ssa|txt)$/i;
    window.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types?.includes("Files")) event.preventDefault();
    }, true);
    window.addEventListener("drop", async (event) => {
      const file = event.dataTransfer?.files?.[0];
      if (!file || !SUB_EXT.test(file.name)) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        const res = await sendToBackground<LoadReply>({ type: "subfile-load", name: file.name, data: toBase64(await file.arrayBuffer()) });
        flash(res && "error" in res ? "⚠ " + res.error : "✓ " + file.name, cues.length ? 1500 : 3000);
      } catch {
        flash(overlayMessage("subfileLoadFailed", "Could not load subtitles"), 3000);
      }
    }, true);

    watchVideoChanges(() => { lastPick = -Infinity; });

    function pickVideoIfNeeded(now: number) {
      if (now - lastPick <= 600 && (!video || video.isConnected)) return;
      lastPick = now;
      const best = findMainVideo(document, video, !!video && wordPop.holdsVideo(video));
      const identity = best ? videoKey(best) : "";
      if (identity !== videoIdentity) {
        wordPop.clear();
        native.clear();
        lastPresentation = "";
      }
      video = best;
      videoIdentity = identity;
    }

    function startLoop() {
      if (!raf) raf = requestAnimationFrame(tick);
    }

    function tick(now: number) {
      const toastText = now < toastUntil ? toast : "";
      raf = cues.length || toastText ? requestAnimationFrame(tick) : 0;
      pickVideoIfNeeded(now);
      const fs = fullscreenElement();
      const isHidden = hidden || !video;
      if (isHidden && !lastHidden) wordPop.clear();
      lastHidden = isHidden;
      const lines: CaptionLines[] = [];
      if (video && cues.length && settingsReady && !isHidden) {
        const t = video.currentTime - offset;
        const indexes = P.activeAt(cues, t);
        const next = P.nextIndex(cues, t);
        ensureTranslated(indexes, next, now);
        for (const i of indexes) lines.push(captionLines(cues[i]!.text, tr.get(i), learn.displayMode, target));
      }

      const nativeMode = video && fs === video;
      const presentation = JSON.stringify([toastText, style, nativeMode ? lines : null, !!nativeMode]);
      if (video && nativeMode) {
        if (presentation !== lastPresentation) {
          wordPop.clear();
          native.set(video, lines, toastText, style);
        }
        box.style.display = "none";
        lastPresentation = presentation;
        return;
      }
      native.clear();
      const rendered = wordPop.render(lines, style, learn, target, source, now, true);
      const hasCaption = !!lines.length || !rendered;
      grip.hidden = !hasCaption || !video;
      if (presentation !== lastPresentation) {
        status.replaceChildren(...(toastText ? [lineEl(toastText, "info", style)] : []));
        lastPresentation = presentation;
      }
      box.style.display = hasCaption || toastText ? "block" : "none";
      if (hasCaption || toastText || host.isConnected) mount(fs);
      if (box.style.display === "none") return;
      const r = video?.getBoundingClientRect() ?? { left: 0, width: innerWidth, bottom: innerHeight, height: innerHeight };
      const scale = Math.min(2.2, Math.max(0.75, r.height / 480));
      placeBox(box, host, r, style, Math.round((style.fontSize || 24) * scale));
      wordPop.position();
    }

    // Keep the original visible and retry failed cues even when the video stays on the same line.
    function ensureTranslated(active: number[], next: number, now: number) {
      const queue = retry;
      if (queue.busy || !showsTranslation(learn.displayMode, target)) return;
      const batch: number[] = [];
      let length = 0;
      const upcoming = next < 0 ? [] : Array.from({ length: Math.min(12 - active.length, cues.length - next) }, (_, i) => next + i);
      for (const i of [...active, ...upcoming]) {
        if (tr.has(i) || !queue.ready(i, now)) continue;
        const size = cues[i]!.text.length;
        if (batch.length >= 12 || (batch.length && length + size > 1200)) break;
        batch.push(i);
        length += size;
      }
      if (!batch.length) return;
      queue.busy = true;
      void translateCaptions(batch.map((i) => cues[i]!.text), target, learn.translator).then((results) => {
        if (queue !== retry) return;
        const finished = performance.now();
        batch.forEach((index, i) => {
          const text = results[i];
          if (text !== undefined) tr.set(index, text);
          queue.record(index, text !== undefined, finished);
        });
      }).finally(() => { queue.busy = false; });
    }

    function clearSubtitles() {
      cues = []; offset = 0; hidden = false;
      toast = ""; toastUntil = 0;
      resetTranslations();
      lastPresentation = "";
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      native.clear();
      wordPop.clear();
      host.remove();
    }
  }
});
