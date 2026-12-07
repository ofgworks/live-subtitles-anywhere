import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import { toBase64 } from "@/lib/bytes";
import { sendToBackground, type Reply, type SubfileInfo, type SubfileTabMessage, type YtMessage, type YtTrack } from "@/lib/messages";
import { getLearn, LIVE_DEFAULTS } from "@/lib/settings";
import { parse, type Cue } from "@/lib/subparse";
import {
  canAutoLoad, cuesToSrt, isYouTubeCaptions, isYouTubeVideo, sameCues, selectTrack,
  youtubeVideoId, YOUTUBE_BRIDGE, YOUTUBE_FILE_PREFIX, YOUTUBE_MATCHES,
  type YouTubeRequest, type YouTubeVideo
} from "@/lib/ytcaptions";

interface LoadedYouTubeFile {
  videoId: string;
  name: string;
  cues: Cue[];
}

function atVideo() {
  return youtubeVideoId(new URL(location.href));
}

export default defineContentScript({
  matches: YOUTUBE_MATCHES,
  allFrames: false,
  runAt: "document_start",
  main(ctx) {
    let videoId: string | null = null;
    let generation = 0;
    let manualRequests = 0;
    let autoSettingRevision = 0;
    let triedAuto = false;
    let fileRevision = 0;
    let loaded: LoadedYouTubeFile | undefined;
    let pending: LoadedYouTubeFile | undefined;
    let active: LoadedYouTubeFile | undefined;
    let hidden = false;
    let style: HTMLStyleElement | undefined;
    let listInFlight: Promise<YouTubeVideo | null> | undefined;
    let loads: Promise<unknown> = Promise.resolve();
    const waiting = new Map<string, (value: unknown) => void>();

    ctx.addEventListener(window, "message", (event) => {
      const message = event.data;
      if (event.source !== window || event.origin !== location.origin
        || message?.channel !== YOUTUBE_BRIDGE || message.direction !== "response"
        || typeof message.id !== "string") return;
      waiting.get(message.id)?.(message.result);
    });

    function request(request: YouTubeRequest, timeout: number): Promise<unknown> {
      return new Promise((resolve) => {
        const id = crypto.randomUUID();
        const finish = (result: unknown) => {
          window.clearTimeout(timer);
          waiting.delete(id);
          resolve(result);
        };
        const timer = window.setTimeout(() => finish(null), timeout);
        waiting.set(id, finish);
        window.postMessage({ channel: YOUTUBE_BRIDGE, direction: "request", id, request }, location.origin);
      });
    }

    function stillOn(id: string, version: number) {
      return generation === version && atVideo() === id;
    }

    function listVideo(id: string, version: number): Promise<YouTubeVideo | null> {
      return listInFlight ??= (async () => {
        for (let attempt = 0; attempt < 30 && stillOn(id, version); attempt++) {
          const video = await request({ type: "list", videoId: id }, 400);
          if (isYouTubeVideo(video)) return stillOn(id, version) ? video : null;
          await new Promise<void>((resolve) => window.setTimeout(resolve, 300));
        }
        return null;
      })().finally(() => {
        if (version === generation) listInFlight = undefined;
      });
    }

    function renderNativeCaptions() {
      if (!active || active.videoId !== atVideo() || hidden) {
        style?.remove();
        return;
      }
      if (!style) {
        style = document.createElement("style");
        style.textContent = ".ytp-caption-window-container { visibility: hidden !important; }";
      }
      if (!style.isConnected) (document.head ?? document.documentElement)?.append(style);
    }

    function queueLoad(load: () => Promise<Reply>): Promise<Reply> {
      const run = loads.then(load);
      loads = run.catch(() => {});
      return run.catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    }

    async function loadTrack(
      id: string, version: number, title: string, track: YtTrack, mayLoad: () => boolean, automatic = false
    ): Promise<Reply> {
      const navigated = { error: "The YouTube video changed." };
      const started = fileRevision;
      const valid = () => stillOn(id, version) && mayLoad() && (!automatic || fileRevision === started);
      if (!valid()) return navigated;
      if (automatic && !canAutoLoad(await currentFile(), YOUTUBE_FILE_PREFIX)) return { ok: true };
      if (!valid()) return navigated;
      const result = await request({ type: "load", videoId: id, track }, 13500);
      if (!valid()) return navigated;
      if (!isYouTubeCaptions(result) || !result.cues.length) {
        return { error: "YouTube did not return captions for this track." };
      }

      const srt = cuesToSrt(result.cues);
      const cues = parse(srt);
      if (!cues.length) return { error: "No usable lines in this YouTube caption track." };
      const name = `${YOUTUBE_FILE_PREFIX}${title} [${track.languageCode}].srt`;
      const data = toBase64(new TextEncoder().encode(srt).buffer);
      const next = { videoId: id, name, cues };
      if (automatic && !canAutoLoad(await currentFile(), YOUTUBE_FILE_PREFIX)) return { ok: true };
      if (!valid()) return navigated;
      const revision = fileRevision;
      pending = next;
      try {
        const reply = await sendToBackground({ type: "subfile-load", name: next.name, data });
        if (reply && "error" in reply) return reply;
        if (!reply?.ok) return { error: "The subtitle file could not be loaded." };
        if (revision === fileRevision) {
          loaded = next;
          active = next;
          hidden = false;
          renderNativeCaptions();
        }
        console.debug(`[Live Subtitles] YouTube captions loaded via ${result.via === "direct" ? "direct timedtext" : "player timedtext"}.`);
        return { ok: true };
      } finally {
        pending = undefined;
      }
    }

    async function handle(message: YtMessage): Promise<YtTrack[] | Reply> {
      refreshVideo();
      const id = videoId;
      const version = generation;
      if (message.type === "yt-captions-list") return id ? (await listVideo(id, version))?.tracks ?? [] : [];
      if (!id) return { error: "Open a YouTube video first." };
      manualRequests++;
      triedAuto = true;
      const video = await listVideo(id, version);
      if (!stillOn(id, version)) return { error: "The YouTube video changed." };
      const tracks = video?.tracks.filter((track) => track.languageCode === message.languageCode
        && (message.auto === undefined || track.auto === message.auto)) ?? [];
      const track = tracks.find((item) => !item.auto) ?? tracks[0];
      if (!video || !track) return { error: "This YouTube caption track is unavailable." };
      return queueLoad(() => loadTrack(id, version, video.title, track, () => true));
    }

    browser.runtime.onMessage.addListener((message: YtMessage | SubfileTabMessage, sender, respond) => {
      if (sender.id !== browser.runtime.id) return false;
      switch (message.type) {
        case "yt-captions-list":
        case "yt-captions-load":
          void handle(message).then(respond, (error: unknown) => {
            respond(message.type === "yt-captions-list" ? [] : { error: String(error) });
          });
          return true;
        case "subfile-cues": {
          const known = [pending, loaded].find((file) => file && sameCues(message.cues, file.cues));
          active = known;
          if (!known) fileRevision++;
          hidden = message.hidden;
          renderNativeCaptions();
          break;
        }
        case "subfile-hidden":
          hidden = message.hidden;
          renderNativeCaptions();
          break;
        case "subfile-close":
          active = undefined;
          loaded = undefined;
          fileRevision++;
          renderNativeCaptions();
          break;
      }
      return false;
    });

    function currentFile() {
      return sendToBackground<SubfileInfo | null>({ type: "subfile-get" });
    }

    function syncVideoFile(previous: string | null, id: string | null, version: number) {
      return queueLoad(async () => {
        // An initial restore broadcast can arrive while file info is in flight.
        for (let attempt = 0; attempt < 2; attempt++) {
          const revision = fileRevision;
          const file = await currentFile();
          if (revision !== fileRevision) continue;
          if (!file?.name.startsWith(YOUTUBE_FILE_PREFIX)) break;
          if (previous) return sendToBackground({ type: "subfile-close" });
          if (id && stillOn(id, version)) {
            loaded = active = { videoId: id, name: file.name, cues: file.cues };
            hidden = file.hidden;
            renderNativeCaptions();
          }
          break;
        }
        return { ok: true };
      });
    }

    async function autoLoad(id: string, version: number) {
      const manualAtStart = manualRequests;
      const settingAtStart = autoSettingRevision;
      const allowed = () => manualRequests === manualAtStart
        && autoSettingRevision === settingAtStart;
      if (!stillOn(id, version) || !allowed() || triedAuto) return;
      const [{ ytCaptions }, { sourceLang }] = await Promise.all([
        getLearn(), browser.storage.local.get<{ sourceLang: string }>({ sourceLang: LIVE_DEFAULTS.sourceLang })
      ]);
      if (!ytCaptions || !stillOn(id, version) || !allowed() || triedAuto) return;
      if (loaded?.videoId === id || !canAutoLoad(await currentFile(), YOUTUBE_FILE_PREFIX)) return;
      if (!stillOn(id, version) || !allowed() || triedAuto) return;
      triedAuto = true;
      const video = await listVideo(id, version);
      const track = video && selectTrack(video.tracks, sourceLang);
      if (!video || !track || !stillOn(id, version) || !allowed()) return;
      await queueLoad(() => loadTrack(id, version, video.title, track, allowed, true));
    }

    function refreshVideo() {
      const id = atVideo();
      if (id === videoId) return;
      const previous = videoId;
      videoId = id;
      const version = ++generation;
      listInFlight = undefined;
      triedAuto = false;
      renderNativeCaptions();
      const synced = syncVideoFile(previous, id, version);
      if (id) void synced.then(() => autoLoad(id, version)).catch(() => {});
    }

    ctx.addEventListener(window, "yt-navigate-finish", refreshVideo, true);
    ctx.addEventListener(window, "wxt:locationchange", refreshVideo);
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.ytCaptions) {
        autoSettingRevision++;
        if (changes.ytCaptions.newValue === true && videoId) {
          if (active?.videoId !== videoId) triedAuto = false;
          void autoLoad(videoId, generation).catch(() => {});
        }
      }
    });
    refreshVideo();
  }
});
