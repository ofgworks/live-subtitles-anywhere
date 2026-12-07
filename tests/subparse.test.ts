import { describe, expect, it } from "vitest";
import { activeAt, decode, fmt, nextIndex, parse } from "../lib/subparse";

const srt = (text: string) => "1\r\n00:00:01,250 --> 00:00:03,500\r\n" + text + "\r\n";

function legacyBytes(text: string, encoding: string): ArrayBuffer {
  const bytes = Array.from({ length: 256 }, (_, index) => index);
  const alphabet = new TextDecoder(encoding).decode(Uint8Array.from(bytes));
  return Uint8Array.from(text, (letter) => {
    const byte = alphabet.indexOf(letter);
    if (byte < 0) throw new Error("Invalid fixture character " + letter);
    return byte;
  }).buffer;
}

describe("subtitle encodings", () => {
  it("removes the UTF-8 BOM and preserves the text", () => {
    const text = srt("İstanbul — مرحبًا");
    expect(decode(new TextEncoder().encode("\uFEFF" + text).buffer)).toBe(text);
  });

  it.each(["windows-1254", "iso-8859-9"])("detects Turkish SRT in %s", (encoding) => {
    const subtitles = "İğne, şişe, ışık, çöl, güç, köprü ve ölçü.";
    const bytes = legacyBytes(srt(subtitles), encoding);
    expect(parse(decode(bytes))[0]?.text).toBe(subtitles);
    expect(parse(decode(bytes, encoding))[0]?.text).toBe(subtitles);
  });

  it("recognizes Turkish even when shared Latin letters outnumber distinctive letters", () => {
    const subtitles = "Çocuk köprüde üç büyük çöp gördü ve çöpleri çöpe attı.";
    expect(parse(decode(legacyBytes(srt(subtitles), "windows-1254")))[0]?.text).toBe(subtitles);
  });

  it("detects Arabic in Windows-1256", () => {
    const subtitles = "السلام عليكم، كيف حالك؟ أهلاً وسهلاً بكم.";
    expect(parse(decode(legacyBytes(srt(subtitles), "windows-1256")))[0]?.text).toBe(subtitles);
  });

  it("preserves Western European subtitles", () => {
    const subtitles = "L'été, près du château, j'ai goûté à la crème brûlée.";
    expect(parse(decode(legacyBytes(srt(subtitles), "windows-1252")))[0]?.text).toBe(subtitles);
  });
});

describe("subtitle cues", () => {
  it("parses SRT timestamps, markup, multiline text and adjacent numbered cues", () => {
    const text = srt("<i>First</i>&nbsp;line\n{\\an8}second line")
      + "2\n00:00:04,000 --> 00:00:05,000\nNext";
    expect(parse(text)).toEqual([
      { start: 1.25, end: 3.5, text: "First line\nsecond line" },
      { start: 4, end: 5, text: "Next" }
    ]);
  });

  it("parses WebVTT identifiers and cue settings", () => {
    expect(parse("WEBVTT\n\ncue-id\n01:02.500 --> 01:04.000 align:start\n<v Teacher>Hi &amp; bye</v>")).toEqual([
      { start: 62.5, end: 64, text: "Hi & bye" }
    ]);
  });

  it("skips WebVTT metadata and NOTE, STYLE and REGION blocks with timing-like lines", () => {
    const file = [
      "\uFEFFWEBVTT example\nKind: captions",
      "NOTE introductory comment\n00:00.000 --> 00:01.000\nIgnored comment",
      "STYLE\n00:00.000 --> 00:01.000\n::cue { color: red; }",
      "REGION\nid:notes\n00:00.000 --> 00:01.000\nIgnored region",
      "NOTEworthy\n00:01.000 --> 00:03.000\n<v Dana><c.blue><i>Hello</i></c></v><00:02.000>!",
      "NOTE\n00:03.000 --> 00:04.000\nIgnored trailing comment"
    ].join("\n\n");
    expect(parse(file)).toEqual([{ start: 1, end: 3, text: "Hello!" }]);
  });

  it("leaves Dialogue and ASS-like headings inside timed SRT text", () => {
    expect(parse(srt('Dialogue: <font color="yellow"><span title="a>b">Hello</span></font><br>[Events]\n2 < 3 > 1'))).toEqual([
      { start: 1.25, end: 3.5, text: "Dialogue: Hello\n[Events]\n2 < 3 > 1" }
    ]);
  });

  it("parses sectionless ASS excerpts and strips mixed formatting", () => {
    expect(parse('Format: Start, End, Text\nDialogue: 0:00:01.00,0:00:03.00,{\\an8}<i>Hi</i>\\N<font color="red">مرحبا</font>')).toEqual([
      { start: 1, end: 3, text: "Hi\nمرحبا" }
    ]);
  });

  it("parses ASS/SSA format columns, dialogue commas, and escaped line breaks", () => {
    const header = "[Script Info]\nTitle: Example\n[Events]\nFormat: Marked, Start, End, Text\n";
    const dialogue = "Dialogue: Marked=0,0:00:01.20,0:00:02.34,{\\i1}Hi, class!\\NNext\\hline\n";
    expect(parse(header + dialogue + dialogue)).toEqual([
      { start: 1.2, end: 2.34, text: "Hi, class!\nNext line" }
    ]);
  });

  it("keeps different cue durations and removes nonadjacent exact duplicates", () => {
    const file = [
      ["00:03", "Same"], ["00:03", "Other"], ["00:03", "Same"], ["00:04", "Same"]
    ].map(([end, text]) => "00:01 --> " + end + "\n" + text).join("\n\n");
    expect(parse(file)).toEqual([
      { start: 1, end: 3, text: "Same" },
      { start: 1, end: 3, text: "Other" },
      { start: 1, end: 4, text: "Same" }
    ]);
  });

  it("rejects malformed or reversed timestamps and empty cues", () => {
    const file = [
      "junk 00:01 --> 00:02\nNot a cue",
      "00:01 --> 00:02.3oops\nBroken suffix",
      "00:01 --> 00:89\nOut of range",
      "00:02 --> 00:01\nReversed",
      "00:01 --> 00:02\n<i></i>"
    ].join("\n\n");
    expect(parse(file)).toEqual([]);
    expect(parse("")).toEqual([]);
    expect(parse("[Script Info]\n[Events]\nFormat: Start, End, Text\nDialogue: :,0:00:03.00,Broken")).toEqual([]);
  });

  it("looks up visible and following cues at their boundaries", () => {
    const cues = parse("00:01 --> 00:04\nFirst\n\n00:02 --> 00:05\nSecond");
    expect(activeAt(cues, 2)).toEqual([0, 1]);
    expect(activeAt(cues, 4)).toEqual([1]);
    expect(activeAt(cues, 5)).toEqual([]);
    expect(nextIndex(cues, 1)).toBe(1);
    expect(nextIndex(cues, 2)).toBe(-1);
    expect(fmt(3661.8)).toBe("1:01:01");
  });
});
