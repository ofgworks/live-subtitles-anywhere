import { describe, expect, it, vi } from "vitest";
import {
  canAutoLoad, cuesToSrt, isYouTubeCaptions, isYouTubeVideo, json3ToCues,
  selectTrack, timedTextToCues, YOUTUBE_FILE_PREFIX
} from "../lib/ytcaptions";
import { parse } from "../lib/subparse";

// Shape of YouTube's timedtext `fmt=json3` response
const manual = {
  events: [
    { tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: "Welcome to the lecture." }] },
    { tStartMs: 1600, dDurationMs: 2000, segs: [{ utf8: "Tom & Jerry <3 şğı" }] },
    { tStartMs: 4000, dDurationMs: 1000, segs: [{ utf8: "\n" }] }, // empty line event
    { tStartMs: 5000, dDurationMs: 1000 } // no segs (window event)
  ]
};

const asr = {
  events: [
    { tStartMs: 0, dDurationMs: 4000, segs: [{ utf8: "today" }, { utf8: " we", tOffsetMs: 300 }, { utf8: " talk", tOffsetMs: 700 }] },
    { tStartMs: 4000, dDurationMs: 3000, segs: [{ utf8: "about" }, { utf8: " entropy", tOffsetMs: 400 }] }
  ]
};

describe("ytcaptions", () => {
  it("json3 → cues drops empty events and keeps timing", () => {
    const cues = json3ToCues(manual);
    expect(cues.length).toBe(2);
    expect(cues[0]!.start).toBe(0);
    expect(cues[0]!.text).toBe("Welcome to the lecture.");
    expect(cues[1]!.start).toBeCloseTo(1.6);
  });

  it("json3 → SRT → parser round-trips text, entities and Turkish letters", () => {
    const back = parse(cuesToSrt(json3ToCues(manual)));
    expect(back.map((c) => c.text)).toEqual(["Welcome to the lecture.", "Tom & Jerry <3 şğı"]);
    expect(back[1]!.start).toBeCloseTo(1.6);
  });

  it("auto (asr) tracks join word segments into readable lines", () => {
    const text = json3ToCues(asr, true).map((c) => c.text).join(" ").replace(/\s+/g, " ");
    expect(text).toContain("today we talk");
    expect(text).toContain("entropy");
  });

  it("bad input gives no cues", () => {
    expect(json3ToCues(null)).toEqual([]);
    expect(json3ToCues({})).toEqual([]);
    expect(cuesToSrt([])).toBe("");
  });

  it("prefers a manual track in the source language", () => {
    const tracks = [
      { languageCode: "en", name: "English (auto)", auto: true },
      { languageCode: "en", name: "English", auto: false },
      { languageCode: "tr", name: "Türkçe", auto: false }
    ];
    expect(selectTrack(tracks, "en")).toEqual(tracks[1]);
    expect(selectTrack(tracks, "tr")?.languageCode).toBe("tr");
  });

  it("converts player VTT and clips overlapping cues", () => {
    const vtt = "WEBVTT\n\n00:00.200 --> 00:02.000\n<v Ada>İlk satır</v>\n\n00:01.000 --> 00:03.000\nİkinci satır";
    expect(timedTextToCues(vtt, false)).toEqual([
      { start: 0.2, end: 1, text: "İlk satır" },
      { start: 1, end: 3, text: "İkinci satır" }
    ]);
  });

  it("reads srv1 and srv3 XML times, breaks and double-escaped srv1 entities", () => {
    const node = (localName: string, attributes: Record<string, string>, children: string[]) => ({
      localName,
      getAttribute: (key: string) => attributes[key] ?? null,
      childNodes: children.map((text) => text === "<br/>" ? { nodeName: "br" } : { textContent: text })
    });
    const srv1 = '<transcript><text start="1.5" dur="2">It&amp;#39;s<br/>şğı</text></transcript>';
    const srv3 = '<timedtext><body><p t="4000" d="1250"><s>Merhaba</s></p></body></timedtext>';
    const parseFromString = vi.fn((body: string) => ({
      querySelectorAll: (selector: string) => {
        expect(selector).toBe("transcript > text, timedtext body > p");
        // Supply the XML DOM's already-decoded text nodes in this Node test.
        if (body === srv1) return [node("text", { start: "1.5", dur: "2" }, ["It&#39;s", "<br/>", "şğı"])];
        return [node("p", { t: "4000", d: "1250" }, ["Merhaba"])];
      }
    }));
    vi.stubGlobal("DOMParser", class { parseFromString = parseFromString; });
    try {
      expect(timedTextToCues(srv1, false)).toEqual([{ start: 1.5, end: 3.5, text: "It's\nşğı" }]);
      expect(timedTextToCues(srv3, false)).toEqual([{ start: 4, end: 5.25, text: "Merhaba" }]);
      expect(parseFromString).toHaveBeenCalledWith(srv1, "application/xml");
      expect(parseFromString).toHaveBeenCalledWith(srv3, "application/xml");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("splits long cues at six seconds and limits each cue to two lines", () => {
    const long = { events: [{ tStartMs: 0, dDurationMs: 26000, segs: [{ utf8: "first\nsecond\nthird" }] }] };
    const cues = json3ToCues(long);
    expect(cues[0]?.text).toBe("first\nsecond");
    expect(cues.at(-1)?.text).toBe("third");
    expect(cues.map(({ end }) => end)).toEqual([6, 12, 13, 19, 25, 26]);
  });

  it("round-trips milliseconds, long timestamps, literal tags and interior blank lines", () => {
    const cue = { start: 360000.001, end: 360001.234, text: "a <b> &\r\n\r\n01:00 --> 01:02" };
    const unusable = [
      { start: NaN, end: 5, text: "invalid" },
      { start: 2.0001, end: 2.0003, text: "rounds to zero duration" },
      { start: 3, end: 4, text: " " }
    ];
    expect(parse(cuesToSrt([cue, ...unusable]))).toEqual([
      { ...cue, text: "a <b> &\n01:00 --> 01:02" }
    ]);
  });

  it("allows automatic replacement only within the caption source's own prefix", () => {
    expect(canAutoLoad(null, YOUTUBE_FILE_PREFIX)).toBe(true);
    expect(canAutoLoad({ name: "YouTube – Lesson [en].srt" }, YOUTUBE_FILE_PREFIX)).toBe(true);
    expect(canAutoLoad({ name: "YouTube Lesson.srt" }, YOUTUBE_FILE_PREFIX)).toBe(false);
    expect(canAutoLoad({ name: "example.com – en.srt" }, YOUTUBE_FILE_PREFIX)).toBe(false);
  });

  it("rejects malformed and oversized data from the page bridge", () => {
    expect(isYouTubeVideo({ title: "Lesson", tracks: [{ name: "English", languageCode: "en", auto: false }] })).toBe(true);
    expect(isYouTubeVideo({ title: "Lesson", tracks: [{ name: "English", languageCode: "en", auto: 0 }] })).toBe(false);
    expect(isYouTubeVideo({ title: "x".repeat(1001), tracks: [] })).toBe(false);
    expect(isYouTubeCaptions({ via: "player", cues: [{ start: 0, end: 1, text: "Hello" }] })).toBe(true);
    expect(isYouTubeCaptions({ via: "player", cues: [{ start: 0, end: Infinity, text: "Hello" }] })).toBe(false);
    expect(isYouTubeCaptions({ via: "player", cues: [{ start: 0, end: 1, text: "x".repeat(8193) }] })).toBe(false);
  });
});
