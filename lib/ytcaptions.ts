import type { YtTrack } from "./messages";
import { parse, type Cue } from "./subparse";

export const YOUTUBE_MATCHES = ["*://*.youtube.com/*"];
export const YOUTUBE_BRIDGE = "live-subtitles:youtube-captions";
export const YOUTUBE_FILE_PREFIX = "YouTube – ";
export const SITE_FILE_SEPARATOR = " – ";

export interface YouTubeVideo {
  title: string;
  tracks: YtTrack[];
}

export interface YouTubeCaptions {
  cues: Cue[];
  via: "direct" | "player";
}

export type YouTubeRequest =
  | { type: "list"; videoId: string }
  | { type: "load"; videoId: string; track: YtTrack };

export function canAutoLoad(file: { name: string } | null, ownPrefix: string): boolean {
  return file === null || file.name.startsWith(ownPrefix);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

export function isYouTubeVideo(value: unknown): value is YouTubeVideo {
  const video = asRecord(value);
  return typeof video?.title === "string" && video.title.length <= 1000
    && Array.isArray(video.tracks) && video.tracks.length <= 500
    && video.tracks.every((value: unknown) => {
      const track = asRecord(value);
      return typeof track?.languageCode === "string" && /^[a-z0-9-]{1,40}$/i.test(track.languageCode)
        && typeof track.name === "string" && track.name.length <= 500 && typeof track.auto === "boolean";
    });
}

export function isYouTubeCaptions(value: unknown): value is YouTubeCaptions {
  const result = asRecord(value);
  if ((result?.via !== "direct" && result?.via !== "player")
    || !Array.isArray(result.cues) || result.cues.length > 50_000) return false;
  let textLength = 0;
  return result.cues.every((value: unknown) => {
    const cue = asRecord(value);
    return typeof cue?.start === "number" && Number.isFinite(cue.start) && cue.start >= 0
      && typeof cue.end === "number" && Number.isFinite(cue.end) && cue.end > cue.start && cue.end <= 1e9
      && typeof cue.text === "string" && cue.text.length <= 8192 && (textLength += cue.text.length) <= 2_000_000;
  });
}

export function sameCues(a: readonly Cue[], b: readonly Cue[]): boolean {
  return a.length === b.length && a.every((cue, index) => {
    const other = b[index]!;
    return cue.start === other.start && cue.end === other.end && cue.text === other.text;
  });
}

export function youtubeVideoId(url: URL): string | null {
  const id = url.pathname === "/watch" ? url.searchParams.get("v")
    : /^\/(?:shorts|live|embed)\/([\w-]{11})(?:\/|$)/.exec(url.pathname)?.[1];
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export function selectTrack(tracks: readonly YtTrack[], sourceLang: string): YtTrack | undefined {
  const preferred = (items: readonly YtTrack[]) => items.find((track) => !track.auto) ?? items[0];
  const match = (lang: string) => {
    const code = lang.toLowerCase();
    const base = code.split("-")[0];
    return preferred(tracks.filter((track) => track.languageCode.toLowerCase() === code))
      ?? preferred(tracks.filter((track) => track.languageCode.toLowerCase().split("-")[0] === base));
  };
  return (sourceLang !== "auto" ? match(sourceLang) : undefined) ?? match("en") ?? preferred(tracks);
}

interface Json3Segment { utf8?: string; tOffsetMs?: number }
interface Json3Event {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: Json3Segment[];
}

const MAX_SECONDS = 6;
const LINE_LENGTH = 42;

function wrap(text: string, auto: boolean): string[] {
  const lines: string[] = [];
  for (const paragraph of auto ? [text] : text.split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/u)) {
      const characters = Array.from(word);
      if (!characters.length) continue;
      if (line && Array.from(line).length + 1 + characters.length > LINE_LENGTH) {
        lines.push(line);
        line = "";
      }
      while (characters.length > LINE_LENGTH) {
        lines.push(characters.splice(0, LINE_LENGTH).join(""));
      }
      const rest = characters.join("");
      line = line ? line + " " + rest : rest;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function boundCues(input: readonly Cue[], auto: boolean): Cue[] {
  const ordered = input.filter((cue) => cue.text.trim() && Number.isFinite(cue.start)
    && Number.isFinite(cue.end) && cue.start >= 0 && cue.end > cue.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const combined: Cue[] = [];
  for (const cue of ordered) {
    const text = auto ? cue.text.replace(/\s+/gu, " ").trim() : cue.text.trim();
    const previous = combined.at(-1);
    if (previous?.start === cue.start) {
      if (previous.text !== text) previous.text += (auto ? " " : "\n") + text;
      previous.end = Math.max(previous.end, cue.end);
      continue;
    }
    if (auto && previous && cue.start < previous.end && previous.text === text) {
      previous.end = Math.max(previous.end, cue.end);
      continue;
    }
    if (previous) previous.end = Math.min(previous.end, cue.start);
    if (auto && previous && cue.start - previous.end <= 0.25 && cue.end - previous.start <= MAX_SECONDS) {
      const joined = previous.text + " " + text;
      if (wrap(joined, true).length <= 2) {
        previous.text = joined;
        previous.end = cue.end;
        continue;
      }
    }
    combined.push({ ...cue, text });
  }

  const result: Cue[] = [];
  for (const { start, end, text } of combined) {
    const lines = wrap(text, auto);
    const duration = end - start;
    const groups = Math.ceil(lines.length / 2);
    for (let index = 0; index < groups; index++) {
      const groupStart = start + duration * index / groups;
      const groupEnd = start + duration * (index + 1) / groups;
      const groupText = lines.slice(index * 2, index * 2 + 2).join("\n");
      for (let at = groupStart; at < groupEnd;) {
        const until = Math.min(at + MAX_SECONDS, groupEnd);
        result.push({ start: at, end: until, text: groupText });
        at = until;
      }
    }
  }
  return result;
}

export function json3ToCues(json: unknown, auto = false): Cue[] {
  const data = json as { events?: Json3Event[] } | null;
  if (!Array.isArray(data?.events)) return [];
  const events = data.events.flatMap((event) => {
    const start = event?.tStartMs;
    if (typeof start !== "number" || !Number.isFinite(start) || !Array.isArray(event.segs)) return [];
    const text = event.segs.map((segment) => segment?.utf8 ?? "").join("");
    if (!text.trim()) return [];
    return [{ start, text, duration: event.dDurationMs, lastWord: event.segs.at(-1)?.tOffsetMs ?? 0 }];
  }).sort((a, b) => a.start - b.start);
  const cues = events.map(({ start, text, duration, lastWord }, index) => {
    const next = events[index + 1]?.start ?? start + 2000;
    const length = typeof duration === "number" && duration > 0
      ? duration : Math.max(500, lastWord + 500, Math.min(next - start, 2000));
    return { start: start / 1000, end: (start + length) / 1000, text };
  });
  return boundCues(cues, auto);
}

// YouTube's own player can request XML or VTT instead of JSON3.
export function timedTextToCues(body: string, auto: boolean): Cue[] {
  const value = body.trim();
  if (value.startsWith("{")) {
    try { return json3ToCues(JSON.parse(value), auto); } catch { return []; }
  }
  if (value.startsWith("WEBVTT")) return boundCues(parse(value), auto);
  if (!value.startsWith("<")) return [];
  const xml = new DOMParser().parseFromString(value, "application/xml");
  const cues = Array.from(xml.querySelectorAll("transcript > text, timedtext body > p"), (node) => {
    const legacy = node.localName === "text";
    const scale = legacy ? 1 : 1000;
    const start = Number(node.getAttribute(legacy ? "start" : "t") ?? NaN) / scale;
    const duration = Number(node.getAttribute(legacy ? "dur" : "d") ?? NaN) / scale;
    const decoded = Array.from(node.childNodes, (child) => child.nodeName === "br" ? "\n" : (child.textContent ?? "")).join("");
    const text = legacy ? decodeLegacyEntities(decoded) : decoded;
    return { start, end: start + duration, text };
  });
  return boundCues(cues, auto);
}

function decodeLegacyEntities(text: string): string {
  const named = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">", nbsp: " " };
  return text.replace(/&(#x[\da-f]+|#\d+|amp|apos|quot|lt|gt|nbsp);/gi, (entity, name: string) => {
    const key = name.toLowerCase();
    if (!key.startsWith("#")) return named[key as keyof typeof named] ?? entity;
    const code = key.startsWith("#x") ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : entity;
  });
}

function timestamp(ms: number): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export function cuesToSrt(cues: readonly Cue[]): string {
  const entries: string[] = [];
  for (const cue of cues) {
    const start = Math.round(cue.start * 1000);
    const end = Math.round(cue.end * 1000);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
    const text = cue.text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean)
      .join("\n").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    if (!text.trim()) continue;
    entries.push(`${entries.length + 1}\n${timestamp(start)} --> ${timestamp(end)}\n${text}\n`);
  }
  return entries.join("\n");
}
