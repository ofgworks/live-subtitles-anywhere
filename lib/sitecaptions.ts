import type { YtTrack } from "./messages";
import { decode, parse, type Cue } from "./subparse";
import { videoPriority, visibleVideoArea } from "./video";
import { SITE_FILE_SEPARATOR } from "./ytcaptions";

export interface SiteTrack extends YtTrack {
  native: TextTrack;
  element?: HTMLTrackElement;
}

export function siteFilePrefix(host: string): string {
  return host + SITE_FILE_SEPARATOR;
}

export function* siteCaptionTracks(video: HTMLVideoElement) {
  const elements = new Map(Array.from(video.querySelectorAll("track"), (element) =>
    [element.track, element] as const));
  for (const native of Array.from(video.textTracks)) {
    if (native.kind !== "subtitles" && native.kind !== "captions") continue;
    const element = elements.get(native);
    // createNativeCaptions adds unlanguaged tracks without a <track> element.
    if (!element && native.kind === "subtitles" && !native.language
      && (native.label === "Subtitles (live)" || native.label === "Subtitles (file)")) continue;
    yield { native, element };
  }
}

export function siteTracks(video: HTMLVideoElement): SiteTrack[] {
  const tracks = new Map<string, SiteTrack>();
  for (const { native, element: trackElement } of siteCaptionTracks(video)) {
    const element = trackElement?.hasAttribute("src") ? trackElement : undefined;
    const languageCode = (native.language || "und").toLowerCase();
    const track = { languageCode, name: native.label || languageCode, auto: false, native, element };
    const previous = tracks.get(languageCode);
    if (!previous || native.mode === "showing" || (!previous.element && element && previous.native.mode !== "showing")) {
      tracks.set(languageCode, track);
    }
  }
  return [...tracks.values()];
}

export function selectSiteTrack<T extends YtTrack>(tracks: readonly T[], sourceLang: string): T | undefined {
  const code = sourceLang.toLowerCase();
  if (code === "auto") return tracks.find((track) => track.languageCode === "en") ?? tracks[0];
  return tracks.find((track) => track.languageCode === code)
    ?? tracks.find((track) => track.languageCode.split("-")[0] === code.split("-")[0]);
}

export function textTrackCues(cues: ArrayLike<TextTrackCue>): Cue[] {
  const result: Cue[] = [];
  for (const cue of Array.from(cues)) {
    const value = cue as Partial<VTTCue>;
    if (typeof value.text !== "string") continue;
    const text = typeof value.getCueAsHTML === "function" ? value.getCueAsHTML().textContent ?? "" : value.text;
    if (Number.isFinite(cue.startTime) && Number.isFinite(cue.endTime)
      && cue.startTime >= 0 && cue.endTime > cue.startTime && text.trim()) {
      result.push({ start: cue.startTime, end: cue.endTime, text });
    }
  }
  return result;
}

async function readNativeCues({ native, element }: SiteTrack): Promise<Cue[]> {
  const previous = native.mode;
  if (previous === "disabled") native.mode = "hidden";
  const read = () => native.cues ? textTrackCues(native.cues) : [];
  try {
    return await new Promise<Cue[]>((resolve) => {
      const finish = (cues: Cue[]) => {
        window.clearTimeout(timeout);
        native.removeEventListener("cuechange", update);
        element?.removeEventListener("load", update);
        element?.removeEventListener("error", done);
        resolve(cues);
      };
      const done = () => finish(read());
      const update = () => {
        const cues = read();
        if (cues.length || element?.readyState === HTMLTrackElement.LOADED) finish(cues);
      };
      const timeout = window.setTimeout(done, 4000);
      native.addEventListener("cuechange", update);
      element?.addEventListener("load", update);
      element?.addEventListener("error", done);
      if (element?.readyState === HTMLTrackElement.ERROR) done();
      else update();
    });
  } finally {
    if (previous === "disabled" && native.mode === "hidden") native.mode = previous;
  }
}

export async function readSiteTrack(track: SiteTrack): Promise<Cue[]> {
  if (track.native.cues?.length) return textTrackCues(track.native.cues);
  const src = track.element?.getAttribute("src")?.trim() ? track.element.src : undefined;
  if (src && /^(https?:|blob:|data:|file:)/i.test(src)) {
    try {
      const response = await fetch(src, { signal: AbortSignal.timeout(4000) });
      const cues = response.ok ? parse(decode(await response.arrayBuffer())) : [];
      if (cues.length) return cues;
    } catch {}
  }
  return readNativeCues(track);
}

export function videoScore(video: HTMLVideoElement | null): number {
  const view = video?.ownerDocument.defaultView;
  if (!video || !view) return 0;
  const area = visibleVideoArea(video.getBoundingClientRect(), view.innerWidth, view.innerHeight);
  return videoPriority(area, !video.paused && !video.ended, !video.muted && video.volume > 0);
}

export function isFrameScore(score: unknown): score is number {
  return typeof score === "number" && Number.isFinite(score) && score >= 0;
}

export function pickMainFrame<T>(candidates: ReadonlyMap<T, { score: number; until: number }>, now: number): T | undefined {
  let main: T | undefined;
  let score = 0;
  for (const [frame, candidate] of candidates) {
    if (candidate.until >= now && candidate.score > score) {
      main = frame;
      score = candidate.score;
    }
  }
  return main;
}
