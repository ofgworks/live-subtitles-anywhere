const RECOGNIZED_HALLUCINATIONS = [
  /^(?:you|thank you|(?:thanks|thank you) for watching|(?:please )?(?:don t forget to )?subscribe|subtitles by .+)$/,
  /^(?:alt ?yazi m ?k|izlediginiz icin (?:cok )?tesekkur(?:ler| ederim| ederiz)|abone olmayi unutmayin)$/,
  /^(?:اشترك(?:وا)? في القناة|لا تنس(?:وا)? الاشتراك في القناة|شكرا? (?:على|لكم على) المشاهدة|ترجمة نانسي (?:قنقر|كنقر))$/
];

function normalize(line: string): string {
  return line.normalize("NFKC").toLowerCase().replace(/\u0307|\u0640|[\u064B-\u065F\u0670]/gu, "")
    .replace(/\s+/g, " ").trim();
}

function isHallucination(line: string): boolean {
  const phrase = normalize(line).normalize("NFD")
    .replace(/\p{M}/gu, "").replace(/ı/g, "i")
    .replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim();
  return !phrase || RECOGNIZED_HALLUCINATIONS.some((pattern) => pattern.test(phrase));
}

function repeatKey(line: string): string {
  return normalize(line).replace(/[.!?,:;…؟،؛]+$/u, "").trimEnd();
}

// Remove entire stock phrases and adjacent repeats while retaining longer dialogue containing them.
export function filterWhisperText(text: string, previous = ""): string {
  const lines = text.split(/\r\n?|\n/u).map((line) => line.trim()).filter((line) => !isHallucination(line));
  const previousLines = previous.split("\n").map(repeatKey);
  if (lines.length === previousLines.length && lines.every((line, i) => repeatKey(line) === previousLines[i])) return "";
  let last = previousLines.at(-1);
  return lines.filter((line) => {
    const key = repeatKey(line);
    if (key === last) return false;
    last = key;
    return true;
  }).join("\n");
}
