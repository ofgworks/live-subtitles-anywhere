import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import { toBase64 } from "@/lib/bytes";
import { sendToBackground, type Reply, type SubfileInfo, type SubfileTabMessage, type YtMessage } from "@/lib/messages";
import { getLearn, LEARN_DEFAULTS, LIVE_DEFAULTS } from "@/lib/settings";
import { isFrameScore, pickMainFrame, readSiteTrack, selectSiteTrack, siteCaptionTracks, siteFilePrefix, siteTracks, videoScore, type SiteTrack } from "@/lib/sitecaptions";
import { parse, type Cue } from "@/lib/subparse";
import { findMainVideo } from "@/lib/video";
import { canAutoLoad, cuesToSrt, sameCues, YOUTUBE_MATCHES } from "@/lib/ytcaptions";

const FRAME_CHANNEL = "live-subtitles:site-caption-frame";
const POLL_MS = 750;
const LEASE_MS = POLL_MS * 4;

interface SiteFile {
  name: string;
  cues: Cue[];
  video: HTMLVideoElement;
  track: TextTrack;
}

function getFile() {
  return sendToBackground<SubfileInfo | null>({ type: "subfile-get" });
}

export default defineContentScript({
  matches: ["<all_urls>"],
  excludeMatches: [...YOUTUBE_MATCHES, "*://*.youtube-nocookie.com/*"],
  allFrames: true,
  matchOriginAsFallback: true,
  main(ctx) {
    const top = window.top!;
    const isTop = window === top;
    const frameToken = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0")).join("");
    const host = location.hostname || new URL(document.baseURI).hostname || "Site";
    const prefix = siteFilePrefix(host);
    const candidates = new Map<Window, { token: string; score: number; until: number }>();
    const previousModes = new Map<TextTrack, TextTrackMode>();
    let enabled = false;
    let sourceLang = LIVE_DEFAULTS.sourceLang;
    let video: HTMLVideoElement | null = null;
    let source: string | MediaProvider | null = null;
    let active: SiteFile | undefined;
    let pending: SiteFile | undefined;
    let hidden = false;
    let revision = 0;
    let selectedUntil = 0;
    let attempted: TextTrack | undefined;
    let manualRevision = 0;
    let manualChosen = false;
    let queue: Promise<unknown> = Promise.resolve();

    function isSelected() {
      return enabled && !!video && selectedUntil > Date.now();
    }

    function renderNative() {
      if (!active || active.video !== video || !isSelected() || hidden) {
        for (const [track, mode] of previousModes) {
          if (track.mode === "hidden") track.mode = mode;
        }
        previousModes.clear();
        return;
      }
      for (const { native: track } of siteCaptionTracks(active.video)) {
        if (track !== active.track && track.mode !== "showing") continue;
        if (!previousModes.has(track)) previousModes.set(track, track.mode);
        track.mode = "hidden";
      }
    }

    function enqueue(run: () => Promise<Reply>): Promise<Reply> {
      const result = queue.then(run).catch((error: unknown) => ({
        error: error instanceof Error ? error.message : String(error)
      }));
      queue = result;
      return result;
    }

    function retireOwnFile() {
      const closing = [pending, active];
      active = undefined;
      revision++;
      renderNative();
      if (!closing.some(Boolean)) return;
      void enqueue(async () => {
        const beforeCheck = revision;
        const file = await getFile();
        if (file && beforeCheck === revision && closing.some((own) =>
          own?.name === file.name && sameCues(own.cues, file.cues))) {
          return sendToBackground({ type: "subfile-close" });
        }
        return { ok: true };
      });
    }

    function refreshVideo(reset = false) {
      const next = enabled ? findMainVideo() : null;
      const nextSource = next?.srcObject ?? next?.currentSrc ?? null;
      if (video === next && source === nextSource && !reset) return;
      video = next;
      source = nextSource;
      attempted = undefined;
      manualChosen = false;
      retireOwnFile();
    }

    function setSelected(selected: boolean, now: number) {
      const held = selectedUntil !== 0;
      selectedUntil = selected ? now + LEASE_MS : 0;
      if (!selected && held) {
        attempted = undefined;
        retireOwnFile();
      }
    }

    function elect(now: number) {
      for (const [frame, entry] of candidates) {
        if (entry.until < now || frame.closed) candidates.delete(frame);
      }
      const winner = pickMainFrame(candidates, now);
      for (const [frame, entry] of candidates) {
        if (frame === window) {
          setSelected(winner === window, now);
        } else {
          frame.postMessage({ channel: FRAME_CHANNEL, kind: "selected", token: entry.token, value: winner === frame }, "*");
        }
      }
    }

    // Frames share scores only. Track metadata and file actions stay in extension messaging.
    ctx.addEventListener(window, "message", (event) => {
      const message = event.data;
      if (!enabled || message?.channel !== FRAME_CHANNEL || typeof message.token !== "string" || message.token.length !== 32) return;
      const now = Date.now();
      const frame = event.source as Window | null;
      if (isTop && frame?.top === window && frame !== window && message.kind === "score" && isFrameScore(message.value)) {
        candidates.set(frame, { token: message.token, score: message.value, until: now + LEASE_MS });
      } else if (!isTop && frame === top && message.kind === "selected" && message.token === frameToken
        && typeof message.value === "boolean") {
        setSelected(message.value, now);
      }
    });

    async function loadTrack(target: HTMLVideoElement, track: SiteTrack, automatic: boolean): Promise<Reply> {
      const started = revision;
      const manualAtStart = manualRevision;
      const valid = () => isSelected() && target === video && revision === started
        && (target.srcObject ?? target.currentSrc) === source
        && (!automatic || manualAtStart === manualRevision);
      const changed = { error: "The video or subtitle file changed." };
      if (!valid()) return changed;
      if (automatic && !canAutoLoad(await getFile(), prefix)) return { ok: true };
      if (!valid()) return changed;
      const srt = cuesToSrt(await readSiteTrack(track));
      const cues = parse(srt);
      if (!valid()) return changed;
      if (!cues.length) return { error: "This video did not return any subtitle lines." };
      const name = `${prefix}${track.languageCode}.srt`;
      const next = { name, cues, video: target, track: track.native };
      const data = toBase64(new TextEncoder().encode(srt).buffer);
      if (automatic) {
        const file = await getFile();
        if (!valid()) return changed;
        if (!canAutoLoad(file, prefix)) return { ok: true };
        if (file?.name === name && sameCues(file.cues, cues)) {
          active = next;
          hidden = file.hidden;
          renderNative();
          return { ok: true };
        }
      }
      pending = next;
      try {
        const reply = await sendToBackground({ type: "subfile-load", name, data });
        if (!reply || "error" in reply) return reply ?? { error: "The subtitle file could not be loaded." };
        if (revision === started) {
          active = next;
          hidden = false;
          renderNative();
        }
        return reply;
      } finally {
        pending = undefined;
      }
    }

    browser.runtime.onMessage.addListener((message: YtMessage | SubfileTabMessage, sender, respond) => {
      if (sender.id !== browser.runtime.id) return false;
      switch (message.type) {
        case "yt-captions-list":
        case "yt-captions-load": {
          if (!isSelected() || !video) return false;
          const tracks = siteTracks(video);
          if (!tracks.length) return false;
          if (message.type === "yt-captions-list") {
            respond(tracks.map(({ name, languageCode, auto }) => ({ name, languageCode, auto })));
            return false;
          }
          const target = video;
          const track = tracks.find((item) => item.languageCode === message.languageCode && message.auto !== true);
          if (!track) return false;
          manualRevision++;
          manualChosen = true;
          attempted = track.native;
          void enqueue(() => loadTrack(target, track, false)).then(respond);
          return true;
        }
        case "subfile-cues":
          active = [pending, active].find((file) => file && sameCues(file.cues, message.cues));
          if (!active) {
            attempted = undefined;
            revision++;
          }
          hidden = message.hidden;
          renderNative();
          break;
        case "subfile-hidden":
          hidden = message.hidden;
          renderNative();
          break;
        case "subfile-close":
          if (active || pending) manualChosen = true;
          else attempted = undefined;
          active = undefined;
          revision++;
          renderNative();
          break;
      }
      return false;
    });

    function tick() {
      if (!enabled) return;
      refreshVideo();
      const now = Date.now();
      const score = videoScore(video);
      if (isTop) {
        candidates.set(window, { token: frameToken, score, until: now + LEASE_MS });
        elect(now);
      } else {
        if (selectedUntil <= now) setSelected(false, now);
        top.postMessage({ channel: FRAME_CHANNEL, kind: "score", token: frameToken, value: score }, "*");
      }
      renderNative();
      if (!isSelected() || !video || manualChosen || (active && attempted)) return;
      const track = selectSiteTrack(siteTracks(video), sourceLang);
      if (!track || track.native === attempted) return;
      const target = video;
      const requested = manualRevision;
      attempted = track.native;
      void enqueue(() => requested === manualRevision && track.native === attempted
        ? loadTrack(target, track, true) : Promise.resolve({ ok: true }));
    }

    function setEnabled(value: boolean) {
      if (enabled === value) return;
      enabled = value;
      if (!enabled) {
        selectedUntil = 0;
        candidates.clear();
        refreshVideo();
      } else if (!isTop) {
        tick();
      }
    }

    let settingsRevision = 0;
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || (!changes.siteCaptions && !changes.sourceLang)) return;
      settingsRevision++;
      if (changes.sourceLang) {
        const value = changes.sourceLang.newValue;
        sourceLang = typeof value === "string" ? value : LIVE_DEFAULTS.sourceLang;
        attempted = undefined;
        manualRevision++;
      }
      if (changes.siteCaptions) {
        const value = changes.siteCaptions.newValue;
        setEnabled(typeof value === "boolean" ? value : LEARN_DEFAULTS.siteCaptions);
      }
    });
    async function initSettings() {
      const initial = settingsRevision;
      const [learn, stored] = await Promise.all([
        getLearn(), browser.storage.local.get<{ sourceLang: string }>({ sourceLang: LIVE_DEFAULTS.sourceLang })
      ]);
      if (initial !== settingsRevision) return initSettings();
      sourceLang = stored.sourceLang;
      setEnabled(learn.siteCaptions);
    }
    void initSettings().catch(() => {});
    ctx.addEventListener(document, "loadstart", (event) => {
      if (enabled && video && event.target === video) refreshVideo(true);
    }, true);
    ctx.setInterval(tick, POLL_MS);
  }
});
