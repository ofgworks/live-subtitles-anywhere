import { defineContentScript } from "wxt/utils/define-content-script";
import type { YtTrack } from "@/lib/messages";
import {
  timedTextToCues, youtubeVideoId, YOUTUBE_BRIDGE, YOUTUBE_MATCHES,
  type YouTubeCaptions, type YouTubeRequest
} from "@/lib/ytcaptions";

interface Track extends YtTrack {
  url: URL;
  vssId?: string;
}

interface PlayerResponse {
  videoDetails?: { videoId?: string; title?: string };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: {
        baseUrl: string;
        languageCode: string;
        name?: { simpleText?: string; runs?: { text: string }[] };
        kind?: string;
        vssId?: string;
      }[];
    };
  };
}

interface Player extends HTMLElement {
  getPlayerResponse?(): PlayerResponse | undefined;
  getOption?(module: string, option: string): Record<string, unknown> | undefined;
  setOption?(module: string, option: string, value: unknown): void;
  isSubtitlesOn?(): boolean;
  toggleSubtitles?(): void;
}

function timedTextUrl(value: string | URL): URL | undefined {
  try {
    const url = new URL(value, location.href);
    if (url.protocol === "https:" && /(?:^|\.)youtube\.com$/.test(url.hostname)
      && url.pathname === "/api/timedtext" && !url.searchParams.has("tlang")) return url;
  } catch {}
}

function currentVideoId() {
  return youtubeVideoId(new URL(location.href));
}

function player(id: string) {
  const players = Array.from(document.querySelectorAll<Player>("#movie_player, .html5-video-player"));
  return players.find((element) => element.getPlayerResponse?.()?.videoDetails?.videoId === id) ?? players[0];
}

function videoInfo(id: string) {
  const page = window as Window & { ytInitialPlayerResponse?: PlayerResponse };
  const current = player(id)?.getPlayerResponse?.();
  const responses = [current, page.ytInitialPlayerResponse].filter((item) => item?.videoDetails?.videoId === id);
  const response = responses.find((item) => item?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length)
    ?? responses[0];
  if (!response) return null;

  const tracks: Track[] = [];
  for (const track of response.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []) {
    const url = timedTextUrl(track.baseUrl);
    if (!url || url.searchParams.get("v") !== id || !track.languageCode) continue;
    tracks.push({
      url, vssId: track.vssId, languageCode: track.languageCode, auto: track.kind === "asr",
      name: track.name?.simpleText ?? track.name?.runs?.map(({ text }) => text).join("") ?? track.languageCode
    });
  }
  return { title: response.videoDetails?.title ?? id, tracks };
}

function trackKey(url: URL): string {
  return JSON.stringify([url.searchParams.get("v"), url.searchParams.get("lang"), url.searchParams.get("kind") === "asr"]);
}

function requestPlayerTrack(element: Player, track: Track): (() => void) | undefined {
  const button = element.querySelector<HTMLButtonElement>(".ytp-subtitles-button");
  const isOn = () => {
    const enabled = element.isSubtitlesOn?.();
    if (typeof enabled === "boolean") return enabled;
    const pressed = button?.getAttribute("aria-pressed");
    return pressed === "true" || pressed === "false" ? pressed === "true" : undefined;
  };
  const wasOn = isOn();
  if (wasOn === undefined) return;
  const previous = element.getOption?.("captions", "track");
  if (wasOn && (!previous?.languageCode || !element.setOption)) return;

  const toggle = element.toggleSubtitles?.bind(element) ?? (
    button && !button.disabled && button.getAttribute("aria-disabled") !== "true" ? () => button.click() : undefined
  );
  if (!wasOn && !toggle) return;
  const option = { languageCode: track.languageCode, kind: track.auto ? "asr" : "", vssId: track.vssId };
  const isTarget = (current: Record<string, unknown> | undefined) =>
    current?.languageCode === track.languageCode && (current.kind === "asr") === track.auto;
  let retry: number | undefined;
  let attempts = 0;
  const reselect = () => {
    // Opening CC may initialize the captions module asynchronously.
    if (!element.isConnected) return;
    try {
      if (isTarget(element.getOption?.("captions", "track"))) return;
      element.setOption?.("captions", "track", option);
    } catch {}
    if (++attempts < 4) retry = window.setTimeout(reselect, 350);
  };
  let closed = false;
  const restore = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener("yt-navigate-start", restore, true);
    window.clearTimeout(retry);
    if (!element.isConnected) return;
    if (previous?.languageCode) {
      try { element.setOption?.("captions", "track", previous); } catch {}
    }
    try {
      const nowOn = isOn();
      if (nowOn !== undefined && nowOn !== wasOn) toggle?.();
    } catch {}
  };
  window.addEventListener("yt-navigate-start", restore, true);
  try {
    if (!wasOn) toggle?.();
    element.setOption?.("captions", "track", option);
    if (wasOn && isTarget(previous)) element.setOption?.("captions", "reload", true);
    retry = window.setTimeout(reselect, 350);
    return restore;
  } catch (error) {
    restore();
    throw error;
  }
}

export default defineContentScript({
  matches: YOUTUBE_MATCHES,
  allFrames: false,
  runAt: "document_start",
  world: "MAIN",
  main() {
    const fetchFromPage = window.fetch.bind(window);
    const captured = new Map<string, string>();
    const listeners = new Map<string, (body: string) => void>();

    function capture(url: URL, body: string) {
      if (url.searchParams.get("v") !== currentVideoId() || !body.trim()) return;
      const key = trackKey(url);
      captured.delete(key);
      captured.set(key, body);
      if (captured.size > 4) captured.delete(captured.keys().next().value!);
      listeners.get(key)?.(body);
    }

    window.fetch = function (...args) {
      const response = fetchFromPage(...args);
      const request = args[0];
      const url = timedTextUrl(request instanceof Request ? request.url : request);
      if (url) {
        void response.then((result) => {
          if (result.ok) return result.clone().text().then((body) => capture(url, body));
        }).catch(() => {});
      }
      return response;
    };

    const xhrOpen = XMLHttpRequest.prototype.open;
    const xhrUrls = new WeakMap<XMLHttpRequest, URL>();
    const xhrObserved = new WeakSet<XMLHttpRequest>();
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
      Reflect.apply(xhrOpen, this, args);
      const url = timedTextUrl(String(args[1]));
      if (!url) {
        xhrUrls.delete(this);
        return;
      }
      xhrUrls.set(this, url);
      if (xhrObserved.has(this)) return;
      xhrObserved.add(this);
      this.addEventListener("load", () => {
        const requested = xhrUrls.get(this);
        if (!requested || this.status < 200 || this.status >= 300) return;
        if (this.responseType === "" || this.responseType === "text") capture(requested, this.responseText);
        else if (this.responseType === "json" && this.response) capture(requested, JSON.stringify(this.response));
        else if (this.responseType === "document" && this.responseXML) {
          capture(requested, new XMLSerializer().serializeToString(this.responseXML));
        } else if (this.responseType === "arraybuffer" && this.response instanceof ArrayBuffer) {
          capture(requested, new TextDecoder().decode(this.response));
        } else if (this.responseType === "blob" && this.response instanceof Blob) {
          void this.response.arrayBuffer().then((bytes) => {
            capture(requested, new TextDecoder().decode(bytes));
          }).catch(() => {});
        }
      });
    };

    async function getCaptions(id: string, track: Track): Promise<YouTubeCaptions | null> {
      const direct = new URL(track.url);
      if (direct.searchParams.has("fmt")) direct.searchParams.set("fmt", "json3");
      else direct.search += "&fmt=json3";
      try {
        const result = await fetchFromPage(direct, { signal: AbortSignal.timeout(4500), cache: "no-store" });
        const cues = result.ok ? timedTextToCues(await result.text(), track.auto) : [];
        if (cues.length) return { cues, via: "direct" };
      } catch {}
      if (currentVideoId() !== id) return null;

      const key = trackKey(track.url);
      const cached = captured.get(key);
      const cachedCues = cached ? timedTextToCues(cached, track.auto) : [];
      if (cachedCues.length) return { cues: cachedCues, via: "player" };

      let restore: (() => void) | undefined;
      let temporaryStyle: HTMLStyleElement | undefined;
      let timeout: number | undefined;
      let cancel: (() => void) | undefined;
      try {
        return await new Promise<YouTubeCaptions | null>((resolve) => {
          cancel = () => resolve(null);
          window.addEventListener("yt-navigate-start", cancel, true);
          timeout = window.setTimeout(cancel, 6500);
          listeners.set(key, (body) => {
            const cues = timedTextToCues(body, track.auto);
            if (cues.length) resolve({ cues, via: "player" });
          });
          const element = player(id);
          if (!element) {
            resolve(null);
            return;
          }
          temporaryStyle = document.createElement("style");
          temporaryStyle.textContent = ".ytp-caption-window-container { visibility: hidden !important; }";
          (document.head ?? document.documentElement)?.append(temporaryStyle);
          restore = requestPlayerTrack(element, track);
          if (!restore) resolve(null);
        });
      } finally {
        if (cancel) window.removeEventListener("yt-navigate-start", cancel, true);
        window.clearTimeout(timeout);
        listeners.delete(key);
        try { restore?.(); } finally { temporaryStyle?.remove(); }
      }
    }

    async function answer(request: YouTubeRequest) {
      if (!request || request.videoId !== currentVideoId()) return null;
      const video = videoInfo(request.videoId);
      if (!video) return null;
      if (request.type === "list") {
        return {
          title: video.title,
          tracks: video.tracks.map(({ languageCode, name, auto }) => ({ languageCode, name, auto }))
        };
      }
      if (request.type !== "load" || !request.track) return null;
      const track = video.tracks.find(({ languageCode, auto }) =>
        languageCode === request.track.languageCode && auto === request.track.auto);
      return track ? getCaptions(request.videoId, track) : null;
    }

    let loading: Promise<unknown> = Promise.resolve();
    window.addEventListener("message", (event) => {
      if (event.source !== window || event.origin !== location.origin) return;
      const message = event.data;
      if (message?.channel !== YOUTUBE_BRIDGE || message.direction !== "request" || typeof message.id !== "string") return;
      const request = message.request as YouTubeRequest | undefined;
      if (!request) return;
      const respond = (result: unknown) => {
        window.postMessage({ channel: YOUTUBE_BRIDGE, direction: "response", id: message.id, result }, location.origin);
      };
      if (request.type === "load") {
        loading = loading.then(() => answer(request)).then(respond, () => respond(null));
      } else {
        void answer(request).then(respond, () => respond(null));
      }
    });
  }
});
