// Subtitle file reading: text-encoding detection + SRT / VTT / ASS / SSA parsing + fast time lookup.

export interface Cue {
  start: number; // seconds
  end: number;
  text: string;
}

// Letters typical for each legacy 8-bit encoding, used to guess the right one.
// Order matters for ties (Western before Central European / Turkish).
const WESTERN_LETTERS = "éèàçêâôîûëïäößñáíóúüãõ";
const TURKISH_LETTERS = "şğŞĞİı";
const LEGACY: [encoding: string, letters: string][] = [
  ["windows-1256", "اليمنوتبرعهدكسفقحجشصطزخذثضظغءأإآةىپچژگکی"],
  ["windows-1251", "оеаинтсрвлкмдпуяыьгзбчйхжшюцщэфъё"],
  ["windows-1253", "αοιετσνηυρπκμλωςάέίόύή"],
  ["windows-1255", "יוהלארבתמשנעדכקפחצגסזטםןךףץ"],
  ["windows-1252", WESTERN_LETTERS],
  ["windows-1250", "ęąłńśćżźěščřžůňťďőűŻŚŁŹĆý"],
  ["windows-1254", WESTERN_LETTERS]
];

export function decode(buf: ArrayBuffer, enc = "auto"): string {
  const bytes = new Uint8Array(buf);
  const clean = (s: string) => s.replace(/^\uFEFF/, ""); // strip the byte-order mark
  if (enc && enc !== "auto") return clean(new TextDecoder(enc).decode(bytes));
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return clean(new TextDecoder("utf-16le").decode(bytes));
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return clean(new TextDecoder("utf-16be").decode(bytes));
  try { return clean(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch {}
  let best = "windows-1252", bestScore = -1;
  let outsideHebrew = 0;
  for (const b of bytes) if (b >= 0xC0 && (b < 0xE0 || b > 0xFA)) outsideHebrew++;
  const LATIN = new Set(["windows-1252", "windows-1250", "windows-1254"]);
  for (const [name, letters] of LEGACY) {
    const text = new TextDecoder(name).decode(bytes);
    let score = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charAt(i);
      if (ch <= "\u007f") continue;
      const inLatinWord = /[A-Za-z]/.test(text.charAt(i - 1) + text.charAt(i + 1));
      // Letters are listed most-common first, so common letters count more
      const pos = letters.indexOf(ch.toLowerCase());
      if (pos >= 0) score += 1 + (letters.length - pos) / letters.length;
      // Windows-1254 and ISO-8859-9 share the same Turkish letters. Reward them in Latin words:
      // ç, ö and ü also occur in Western encodings and should count equally in either guess.
      if (name === "windows-1254" && inLatinWord && TURKISH_LETTERS.includes(ch)) score += 3;
      // Non-Latin scripts don't sit inside Latin words ("Cafй" means the guess is wrong)
      if (!LATIN.has(name) && inLatinWord) score -= 2;
    }
    // Hebrew text only uses bytes E0–FA; Russian also uses capitals (C0–DF) and ы ь э ю я (FB–FF)
    if (name === "windows-1255" && outsideHebrew === 0) score *= 1.5;
    if (name === "windows-1251" && outsideHebrew === 0) score *= 0.5;
    if (score > bestScore) { best = name; bestScore = score; }
  }
  return clean(new TextDecoder(best).decode(bytes));
}

const TIMESTAMP = /^(?:(\d+):)?([0-5]?\d):([0-5]?\d(?:[.,]\d+)?)$/;

function parseTime(s: string | undefined): number {
  const match = TIMESTAMP.exec(s?.trim() ?? "");
  if (!match) return NaN;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]!.replace(",", "."));
}

function cleanText(t: string): string {
  return t
    .replace(/\{\\[^}]*\}/g, "")          // {\an8} style tags
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][\w:-]*(?:\.[^\s."'<>]+)*(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>|<\d{2}:(?:\d{2}:)?\d{2}\.\d{3}>/gi, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d+)?)(?=\s|$)/;

function parseSrtVtt(lines: string[], isVtt: boolean): Cue[] {
  const out: Cue[] = [];
  const line = (k: number) => lines[k] ?? "";
  let i = 0;
  if (isVtt) while (i < lines.length && line(i).trim() && !TIMING.test(line(i))) i++;
  for (; i < lines.length; i++) {
    if (isVtt && !line(i - 1).trim() && /^(?:NOTE(?:[ \t]|$)|(?:STYLE|REGION)[ \t]*$)/.test(line(i))) {
      while (i + 1 < lines.length && line(i + 1).trim()) i++;
      continue;
    }
    const m = TIMING.exec(line(i));
    if (!m) continue;
    const buf: string[] = [];
    let j = i + 1;
    while (j < lines.length && line(j).trim() !== "" && !TIMING.test(line(j))) buf.push(line(j++));
    // Files without blank lines: drop the next cue's number that got swallowed
    if (j < lines.length && TIMING.test(line(j)) && /^\d+$/.test(buf.at(-1)?.trim() ?? "")) buf.pop();
    i = j - 1;
    const start = parseTime(m[1]), end = parseTime(m[2]);
    const t = cleanText(buf.join("\n"));
    if (t && isFinite(start) && isFinite(end) && end > start) out.push({ start, end, text: t });
  }
  return out;
}

function parseAss(lines: string[]): Cue[] {
  const out: Cue[] = [];
  let fmt = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  let inEvents = true; // An ASS excerpt can contain only Format and Dialogue records.
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue; }
    if (!inEvents) continue;
    if (/^format\s*:/i.test(line)) {
      fmt = line.slice(line.indexOf(":") + 1).split(",").map((s) => s.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue\s*:/i.test(line)) continue;
    let rest = line.slice(line.indexOf(":") + 1);
    const parts: string[] = [];
    for (let k = 0; k < fmt.length - 1; k++) {
      const c = rest.indexOf(",");
      if (c < 0) break;
      parts.push(rest.slice(0, c));
      rest = rest.slice(c + 1);
    }
    parts.push(rest);
    const get = (n: string) => parts[fmt.indexOf(n)];
    const start = parseTime(get("start")), end = parseTime(get("end"));
    const t = cleanText((get("text") || "")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\N|\\n/g, "\n")
      .replace(/\\h/g, " "));
    if (t && isFinite(start) && isFinite(end) && end > start) out.push({ start, end, text: t });
  }
  return out;
}

export function parse(text: string): Cue[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const isVtt = /^WEBVTT(?:[ \t]|$)/.test(lines[0]!);
  let isAss = false;
  if (!isVtt) for (const line of lines) {
    if (TIMING.test(line)) break;
    if (/^\s*(?:\[(?:script info|events)\]\s*$|dialogue\s*:)/i.test(line)) { isAss = true; break; }
  }
  const cues = isAss ? parseAss(lines) : parseSrtVtt(lines, isVtt);
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  // Exact duplicates can be separated by other cues on the same ASS time range.
  const seen = new Set<string>();
  return cues.filter((cue, i) => {
    const previous = cues[i - 1];
    if (cue.start !== previous?.start || cue.end !== previous.end) seen.clear();
    if (seen.has(cue.text)) return false;
    seen.add(cue.text);
    return true;
  });
}

function lastStartAtOrBefore(cues: readonly Cue[], t: number): number {
  let lo = 0, hi = cues.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid]!.start <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

// Indexes of cues visible at time t (max 3)
export function activeAt(cues: readonly Cue[], t: number): number[] {
  const out: number[] = [];
  const k = lastStartAtOrBefore(cues, t);
  for (let j = k; j >= 0 && k - j < 30; j--) if (cues[j]!.end > t) out.unshift(j);
  return out.slice(-3);
}

export function nextIndex(cues: readonly Cue[], t: number): number {
  const k = lastStartAtOrBefore(cues, t) + 1;
  return k < cues.length ? k : -1;
}

export function fmt(sec: number): string {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}
