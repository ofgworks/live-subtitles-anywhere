import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import * as S from "@/lib/style";
import type { StyleSettings } from "@/lib/style";
import {
  sendToBackground,
  type LiveOverlayMessage, type LiveTime
} from "@/lib/messages";
import { LEARN_DEFAULTS, LIVE_DEFAULTS, getLearn, getStyle, onLearnChanged, onStyleChanged } from "@/lib/settings";
import {
  addDragGrip, CaptionRetry, captionLines, createNativeCaptions, createOverlay, lineEl, onDisplayShortcut,
  overlayMessage, placeBox, showsTranslation, translateCaptions, type Rect
} from "@/lib/overlay";
import { createWordPop } from "@/lib/wordpop";
import { Timeline, type TimedCue } from "@/lib/timeline";
import { createVideoKey, findMainVideo, fullscreenElement, visibleVideoArea, watchVideoChanges } from "@/lib/video";

declare global {
  interface Window { __liveSubsWake?: () => void }
}

const MAX_TIMELINES = 5;      // videos remembered per page (an ad in the middle counts as one)
// One subtitle at a time: each new line replaces the previous one
const HOLD = 2.5;             // keep a line this long after its last words (video seconds)
const SHOW_AFTER_ARRIVAL = 7000; // ms a line that just arrived stays up, even if its moment has passed

type Subtitle = Extract<LiveOverlayMessage, { type: "subtitle" }>;

// Live (AI) mode: draws the subtitles over the video. Injected into every frame; the frame that plays
// the video keeps its subtitles by video time, so rewinding shows them again instantly and in sync.
export default defineContentScript({
  registration: "runtime",
  main() {
    if (window.__liveSubsWake) { window.__liveSubsWake(); return; }
    window.__liveSubsWake = wake;

    let style: StyleSettings = { ...S.DEFAULTS };
    let target = LIVE_DEFAULTS.targetLang, source = LIVE_DEFAULTS.sourceLang;
    let learn = LEARN_DEFAULTS, settingsReady = false;
    let video: HTMLVideoElement | null = null, key = "", reportedArea = -1, lastPick = -1e9, lastReport = 0;
    let raf = 0, active = true, lastPresentation = "", lastHidden = false;
    let toast: { text: string; color: string; until: number } | null = null;
    const timelines = new Map<string, Timeline>();
    const arrivals = new WeakMap<TimedCue, number>(); // when each line arrived (performance.now)
    let untimed: TimedCue | null = null, lastUntimed = -1e9; // newest line with no video to time it against
    let untimedSegmentId: number | undefined;
    let streamSegment: { id: number; videoKey: string; final: boolean; draft: TimedCue | null } | null = null;
    let retry = new CaptionRetry<TimedCue>();
    const videoKey = createVideoKey();
    const { host, root, box, mount } = createOverlay();
    host.id = "live-subs-overlay";
    const wordPop = createWordPop(box, () => video);
    const native = createNativeCaptions("live");
    const status = document.createElement("div");
    const grip = addDragGrip(box, "live", () => video?.getBoundingClientRect() ?? null,
      () => style, (position) => { style = { ...style, position }; });
    box.append(status);

    // ---------- sound off, subtitles on ----------
    // Muting the player would silence the audio we transcribe. So when the player mutes (or its volume
    // hits 0), we un-mute the element and silence the sound on our side instead (the offscreen playback).
    let extMuted = false, ignoreVolumeUntil = 0, lastVolume = 1;
    let watched: HTMLVideoElement | null = null;
    const chip = document.createElement("button");
    chip.textContent = overlayMessage("liveMutedChip", "🔇 Sound off · subtitles on · click for sound");
    Object.assign(chip.style, {
      position: "absolute", zIndex: "3", display: "none", cursor: "pointer", pointerEvents: "auto",
      font: "600 12px system-ui, sans-serif", color: "#fff", background: "rgba(20, 22, 28, 0.85)",
      padding: "5px 10px", borderRadius: "999px", border: "1px solid rgba(255,255,255,0.25)"
    });
    root.append(chip);
    chip.onclick = (e) => { e.stopPropagation(); sendToBackground({ type: "live-mute", muted: false }).catch(() => {}); };

    function onVolume() {
      const v = video;
      if (!v || !active || performance.now() < ignoreVolumeUntil) return;
      if (v.muted || v.volume === 0) {
        ignoreVolumeUntil = performance.now() + 300; // our own change below fires volumechange too
        v.muted = false;
        if (v.volume === 0) v.volume = lastVolume;
        if (!extMuted) sendToBackground({ type: "live-mute", muted: true }).catch(() => {});
      } else {
        lastVolume = v.volume;
        if (extMuted) sendToBackground({ type: "live-mute", muted: false }).catch(() => {}); // un-muted in the player
      }
    }

    function watchVolume(v: HTMLVideoElement | null) {
      if (v === watched) return;
      watched?.removeEventListener("volumechange", onVolume);
      v?.addEventListener("volumechange", onVolume);
      watched = v;
      if (v) onVolume(); // already muted when live mode started
    }

    // AI subtitles have their own style (edited in the popup)
    void getStyle("live").then((s) => { style = s; }).catch(() => {});
    onStyleChanged("live", (s) => { style = s; });
    void Promise.all([browser.storage.local.get<{ targetLang: string; sourceLang: string }>({ targetLang: target, sourceLang: source }), getLearn()])
      .then(([s, initialLearn]) => { target = s.targetLang; source = s.sourceLang; learn = initialLearn; })
      .catch(() => {}).finally(() => { settingsReady = true; });
    onLearnChanged((s) => {
      if (s.translator !== learn.translator) retry = new CaptionRetry();
      learn = s;
    });
    browser.storage.onChanged.addListener((ch, area) => {
      if (area !== "local" || (!ch.targetLang && !ch.sourceLang)) return;
      if (ch.targetLang) target = (ch.targetLang.newValue as string | undefined) ?? LIVE_DEFAULTS.targetLang;
      if (ch.sourceLang) source = (ch.sourceLang.newValue as string | undefined) ?? LIVE_DEFAULTS.sourceLang;
      retry = new CaptionRetry();
    });
    const shortcutHidden = onDisplayShortcut(
      () => active && (!!video || window.top === window),
      (text) => { toast = { text, color: "#9fb6ff", until: performance.now() + 1000 }; }
    );

    // ---------- which video, and which of its timelines ----------
    watchVideoChanges(() => { lastPick = -Infinity; });

    function timeline(k: string): Timeline {
      let tl = timelines.get(k);
      if (!tl) {
        tl = new Timeline();
        timelines.set(k, tl);
        if (timelines.size > MAX_TIMELINES) timelines.delete(timelines.keys().next().value!);
      }
      return tl;
    }

    function pickVideo(now: number) {
      lastPick = now;
      const best = findMainVideo(document, video, !!video && wordPop.holdsVideo(video));
      const nextKey = best ? videoKey(best) : "";
      if (nextKey !== key) {
        wordPop.clear();
        native.clear();
        if (key) untimed = null;
        if (streamSegment) streamSegment.draft = null;
        retry = new CaptionRetry();
        lastPresentation = "";
      }
      video = best;
      key = nextKey;
      watchVolume(video);
      const r = video?.getBoundingClientRect();
      const area = r ? Math.round(visibleVideoArea(r, innerWidth, innerHeight)) : 0;
      // Tell the background this frame plays the video (repeated so a restarted background learns it again)
      if (area !== reportedArea || (area && now - lastReport > 2000)) {
        reportedArea = area;
        lastReport = now;
        sendToBackground({ type: "live-video-frame", area }).catch(() => {});
      }
    }

    // ---------- messages ----------
    browser.runtime.onMessage.addListener((msg: LiveOverlayMessage, _sender, sendResponse) => {
      switch (msg.type) {
        case "live-time-query": {
          if (!active) return false;
          if (!video || !video.isConnected || performance.now() - lastPick > 600) pickVideo(performance.now());
          if (!video) return false; // only the frame with the video answers
          const t = video.currentTime;
          sendResponse({
            t, paused: video.paused, rate: video.playbackRate, volume: video.muted ? 0 : video.volume, videoKey: key,
            covered: msg.from !== null && timeline(key).isCovered(msg.from, t)
          } satisfies LiveTime);
          return false;
        }
        case "subtitle":
          wake();
          addLine(msg);
          break;
        case "live-covered":
          timeline(msg.timing.videoKey).cover(msg.timing.start, msg.timing.end);
          break;
        case "status":
          wake();
          toast = { text: msg.text, color: "#9fb6ff", until: performance.now() + 4000 };
          break;
        case "error":
          wake();
          toast = { text: "⚠ " + msg.text, color: "#ff9a9a", until: performance.now() + 7000 };
          break;
        case "live-muted":
          extMuted = msg.muted;
          break;
        case "remove":
          // Live mode is over: the sound comes back through the page, so honour a mute made during it
          if (extMuted && video) { ignoreVolumeUntil = performance.now() + 300; video.muted = true; }
          extMuted = false;
          watchVolume(null);
          active = false;
          reportedArea = -1;
          untimed = null; toast = null;
          streamSegment = null;
          untimedSegmentId = undefined;
          retry = new CaptionRetry();
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
          wordPop.clear();
          native.clear();
          host.remove();
          lastPresentation = "";
          break;
      }
      return false;
    });

    function addLine({ source: text, translated, lang, timing, segmentId, final }: Subtitle) {
      const now = performance.now();
      if (final === false && segmentId === undefined) return;
      if (segmentId !== undefined) {
        if (now - lastPick > 600 || (video && !video.isConnected)) pickVideo(now);
        // The stream assigns increasing IDs. A delayed final can still fill its timeline
        // while a newer segment supplies the text on screen.
        if (!streamSegment || segmentId > streamSegment.id) {
          streamSegment = { id: segmentId, videoKey: timing?.videoKey ?? key, final: false, draft: null };
        }
        const latest = streamSegment.id === segmentId;
        const sameVideo = streamSegment.videoKey === key;
        if (latest && streamSegment.final) return;
        if (final === false) {
          if (!latest || !sameVideo) return;
          const draft: TimedCue = { start: 0, end: 0, text, translations: new Map() };
          if (translated) draft.translations.set(lang, translated);
          streamSegment.draft = text.trim() ? draft : null;
          arrivals.set(draft, now);
          return;
        }
        if (latest) {
          streamSegment.final = true;
          streamSegment.draft = null;
        }
        if (!timing && (!latest || !sameVideo)) return;
      }
      if (!text.trim()) return; // An empty final clears the draft without adding a cue.
      if (segmentId === undefined) {
        if (streamSegment) streamSegment.draft = null;
        if (untimedSegmentId !== undefined) {
          untimed = null;
          untimedSegmentId = undefined;
        }
      }
      let cue: TimedCue;
      if (timing) {
        cue = timeline(timing.videoKey).add(timing.start, timing.end, text);
      } else {
        cue = { start: 0, end: 0, text, translations: new Map() };
        untimed = cue;
        untimedSegmentId = segmentId;
        lastUntimed = now;
      }
      arrivals.set(cue, now);
      if (translated) cue.translations.set(lang, translated);
    }

    // ---------- the subtitle on screen: the newest line only ----------
    // Works the same on a first watch (lines arrive a little late) and on a rewind (all lines known).
    function currentCue(now: number): TimedCue | null {
      const draft = streamSegment?.draft;
      if (draft && now - (arrivals.get(draft) ?? -Infinity) < SHOW_AFTER_ARRIVAL) return draft;
      const recentUntimed = untimed && now - lastUntimed < SHOW_AFTER_ARRIVAL
        && (untimedSegmentId === undefined || untimedSegmentId === streamSegment?.id) ? untimed : null;
      if (recentUntimed && untimedSegmentId !== undefined) {
        ensureTranslated([recentUntimed], now);
        return recentUntimed;
      }
      const tl = video && key ? timelines.get(key) : undefined;
      if (video && tl) {
        const t = video.currentTime;
        const next = tl.nextIndex(t);
        const last = tl.cues[(next >= 0 ? next : tl.cues.length) - 1]; // newest line that started by now
        const arrived = last ? (arrivals.get(last) ?? -Infinity) : -Infinity;
        if (last && (t <= last.end + HOLD || now - arrived < SHOW_AFTER_ARRIVAL)) {
          ensureTranslated([last, ...(next >= 0 ? tl.cues.slice(next, next + 8) : [])], now);
          return last;
        }
      }
      if (recentUntimed) {
        ensureTranslated([recentUntimed], now);
        return recentUntimed;
      }
      return null;
    }

    // ---------- translation of remembered lines (e.g. after changing the language) ----------
    function ensureTranslated(cues: TimedCue[], now: number) {
      const lang = target;
      const queue = retry;
      if (queue.busy || source === lang || !showsTranslation(learn.displayMode, lang)) return;
      const batch = cues.filter((cue) => !cue.translations.has(lang) && queue.ready(cue, now)).slice(0, 12);
      if (!batch.length) return;
      queue.busy = true;
      void translateCaptions(batch.map((cue) => cue.text), lang, learn.translator, source).then((results) => {
        if (queue !== retry) return;
        const finished = performance.now();
        batch.forEach((cue, i) => {
          const result = results[i];
          if (result && !cue.translations.has(lang)) cue.translations.set(lang, result);
          queue.record(cue, cue.translations.has(lang), finished);
        });
      }).finally(() => { queue.busy = false; });
    }

    // ---------- drawing ----------
    function wake() {
      if (!active) lastPick = -Infinity;
      active = true;
      if (!raf) raf = requestAnimationFrame(tick);
    }

    function tick(now: number) {
      raf = active ? requestAnimationFrame(tick) : 0;
      if (now - lastPick > 600 || (video && !video.isConnected)) pickVideo(now);
      const fs = fullscreenElement();
      const hidden = shortcutHidden() || (!!fs && !video);
      const cue = settingsReady && !hidden ? currentCue(now) : null;
      const line = cue && captionLines(cue.text, cue.translations.get(target), learn.displayMode, target);
      if (toast && toast.until <= now) toast = null;
      if (hidden && !lastHidden) wordPop.clear();
      lastHidden = hidden;
      const nativeMode = video && fs === video;
      const presentation = JSON.stringify([toast, style, nativeMode ? line : null, !!nativeMode]);
      if (video && nativeMode) {
        if (presentation !== lastPresentation) {
          wordPop.clear();
          native.set(video, line ? [line] : [], toast?.text ?? "", style);
        }
        box.style.display = chip.style.display = "none";
        lastPresentation = presentation;
        return;
      }
      native.clear();
      const rendered = wordPop.render(line ? [line] : [], style, learn, target, source, now);
      const hasCaption = !!line || !rendered;
      grip.hidden = !hasCaption || !video;
      if (presentation !== lastPresentation) {
        status.replaceChildren(...(toast ? [lineEl(toast.text, "info", style, toast.color)] : []));
        lastPresentation = presentation;
      }
      box.style.display = hasCaption || toast ? "block" : "none";
      if (hasCaption || toast || (extMuted && video) || host.isConnected) mount(fs);
      if (hasCaption || toast) position();
      placeChip();
    }

    // The "sound off" chip sits in the top-left corner of the video
    function placeChip() {
      const r = extMuted && video ? video.getBoundingClientRect() : null;
      if (!r || r.bottom < 0 || r.top > window.innerHeight) { chip.style.display = "none"; return; }
      chip.style.display = "block";
      const bounds = host.getBoundingClientRect();
      chip.style.left = Math.max(4, r.left - bounds.left + 12) + "px";
      chip.style.top = Math.max(4, r.top - bounds.top + 12) + "px";
    }

    // Sit over the video when there is one; otherwise use the whole window
    function position() {
      const vh = window.innerHeight;
      const r: Rect = video?.getBoundingClientRect() ?? { left: 0, width: window.innerWidth, bottom: vh, height: vh };
      placeBox(box, host, r, style, style.fontSize || 24);
      wordPop.position();
    }

    wake();
  }
});
