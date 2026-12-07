import { describe, expect, it } from "vitest";
import { downsample, encodeWav, rms } from "../lib/wav";

describe("audio encoding", () => {
  it("calculates RMS for silence and mixed samples", () => {
    expect(rms(new Float32Array())).toBe(0);
    expect(rms(Float32Array.of(0, 1, 0, -1))).toBeCloseTo(Math.SQRT1_2);
  });

  it("averages PCM samples to 16 kHz", () => {
    const samples = Float32Array.of(0, 0.5, 1, -1, -0.5, 0, 1);
    expect(downsample(samples, 48000)).toEqual(Float32Array.of(0.5, -0.5));
    expect(downsample(samples, 16000)).toBe(samples);
  });

  it("resamples a low input rate without inserting zeros", () => {
    expect(downsample(Float32Array.of(0.5, 1), 8000)).toEqual(Float32Array.of(0.5, 0.75, 1, 1));
  });

  it("writes a little-endian mono PCM WAV header and clips samples", () => {
    const buffer = encodeWav(Float32Array.of(-2, -0.5, 0, 0.5, 2));
    const view = new DataView(buffer);
    const tag = (offset: number) => new TextDecoder().decode(buffer.slice(offset, offset + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(view.getUint32(4, true)).toBe(buffer.byteLength - 8);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(10);
    expect(Array.from({ length: 5 }, (_, i) => view.getInt16(44 + 2 * i, true)))
      .toEqual([-32768, -16384, 0, 16383, 32767]);
  });
});
