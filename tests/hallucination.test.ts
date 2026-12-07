import { describe, expect, it } from "vitest";
import { filterWhisperText } from "../lib/hallucination";

describe("Whisper text filter", () => {
  it.each([
    "Altyazı M.K.", "ALTYAZI MK.", "İzlediğiniz için teşekkürler!",
    "Abone olmayı unutmayın.", "Thanks for watching!", "Subtitles by Jane",
    "اشترك في القناة", "تَرجمةُ نانسي قنقر.", "شكرًا على المشاهدة!", "…♪"
  ])("drops the standalone line %s", (text) => {
    expect(filterWhisperText(text)).toBe("");
  });

  it("preserves dialogue that contains a filtered phrase", () => {
    const text = "‘Thanks for watching’ is how the episode ends.\nAltyazı M.K.\nهذا درس اللغة العربية.";
    expect(filterWhisperText(text)).toBe("‘Thanks for watching’ is how the episode ends.\nهذا درس اللغة العربية.");
  });

  it("drops consecutive repeated lines within and across chunks", () => {
    expect(filterWhisperText("FIRST LINE!\nNext line.\nNext line.\nLast line.", "First line."))
      .toBe("Next line.\nLast line.");
    expect(filterWhisperText("one\nTWO!", "One.\ntwo.")).toBe("");
    expect(filterWhisperText("One.\nTwo.\nOne.")).toBe("One.\nTwo.\nOne.");
    expect(filterWhisperText("C++\nC#")).toBe("C++\nC#");
  });
});
