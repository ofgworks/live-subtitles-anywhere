import { describe, expect, it } from "vitest";
import { Chunker } from "../lib/chunker";

const silence = (length: number) => new Float32Array(length);
const speech = (length: number) => new Float32Array(length).fill(0.5);

describe("Chunker", () => {
  it("cuts loud audio at a pause after the minimum duration", () => {
    const chunker = new Chunker({ sampleRate: 100 });
    expect(chunker.push(speech(100))).toBeNull();
    expect(chunker.push(silence(20))).toBeNull();
    expect(chunker.started).toBe(true);
    expect(chunker.push(silence(30))).toEqual({
      samples: Float32Array.from([...speech(100), ...silence(50)]),
      seconds: 1.5, loud: true, hardCut: false
    });
    expect(chunker.started).toBe(false);
  });

  it("includes lead-in after a hard cut without shifting the new chunk duration", () => {
    const chunker = new Chunker({ sampleRate: 100 });
    expect(chunker.push(speech(400))).toMatchObject({ seconds: 4, hardCut: true });
    expect(chunker.push(silence(150), false)).toEqual({
      samples: Float32Array.from([...speech(30), ...silence(150)]),
      seconds: 1.5, loud: false, hardCut: false
    });
  });

  it("waits for budget until the hard cap and drops pending audio on reset", () => {
    const chunker = new Chunker({ sampleRate: 100 });
    expect(chunker.push(speech(400), false)).toBeNull();
    expect(chunker.push(speech(800), false)).toMatchObject({ seconds: 12, loud: true, hardCut: true });
    chunker.push(speech(20));
    chunker.reset();
    expect(chunker.started).toBe(false);
    expect(chunker.push(silence(150), false)?.samples).toEqual(silence(150));
  });
});
