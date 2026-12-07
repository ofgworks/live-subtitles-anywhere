import { describe, expect, it } from "vitest";
import { Timeline } from "../lib/timeline";

describe("Timeline", () => {
  it("sorts arrivals by video time and serves them on rewind", () => {
    const timeline = new Timeline();
    timeline.add(4, 5, "later");
    timeline.add(1, 2, "earlier");
    expect(timeline.cues.map(({ text }) => text)).toEqual(["earlier", "later"]);
    expect(timeline.activeAt(4)).toEqual([1]);
    expect(timeline.activeAt(1)).toEqual([0]);
    expect(timeline.nextIndex(2)).toBe(1);
  });

  it("retains translations when the same cue arrives twice", () => {
    const timeline = new Timeline();
    const cue = timeline.add(1, 2, "word");
    cue.translations.set("tr", "kelime");
    expect(timeline.add(1.1, 2.1, "word")).toBe(cue);
    expect(timeline.cues).toHaveLength(1);
    expect(cue.translations.get("tr")).toBe("kelime");
  });

  it("merges covered ranges within tolerance and clears coverage on reset", () => {
    const timeline = new Timeline();
    timeline.cover(3.2, 5);
    timeline.add(1, 3, "speech");
    timeline.cover(7, 8);
    expect(timeline.isCovered(1, 5)).toBe(true);
    expect(timeline.isCovered(4, 8)).toBe(false);
    timeline.cover(5, 7);
    expect(timeline.isCovered(1, 8)).toBe(true);
    timeline.clear();
    expect(timeline.isCovered(1, 8)).toBe(false);
    expect(timeline.cues).toEqual([]);
  });
});
