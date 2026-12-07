import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCloudEngine } from "../lib/asr/cloud";
import { AsrQueue } from "../lib/asr/queue";
import type { AsrResult } from "../lib/asr/types";

type Job = { capturedAt: number; queuedAt: number; id: number };
const job = (id: number, age = 0): Job => ({ capturedAt: Date.now() - age, queuedAt: Date.now(), id });
const result = { text: "Speech." };

beforeEach(() => { vi.useFakeTimers({ now: 0 }); });
afterEach(() => { vi.useRealTimers(); });

describe("the local ASR queue", () => {
  it("runs one inference at a time and keeps only the newest waiting chunk", async () => {
    const first = Promise.withResolvers<AsrResult>();
    const run = vi.fn<(job: Job) => Promise<AsrResult>>()
      .mockReturnValueOnce(first.promise).mockResolvedValue(result);
    const publish = vi.fn();
    const queue = new AsrQueue<Job>({ run, publish, now: Date.now });
    queue.push(job(1));
    await vi.advanceTimersByTimeAsync(1000);
    queue.push(job(2));
    await vi.advanceTimersByTimeAsync(1000);
    queue.push(job(3));
    expect(run.mock.calls.map(([j]) => j.id)).toEqual([1]);

    first.resolve(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.mock.calls.map(([j]) => j.id)).toEqual([1, 3]);
    expect(publish.mock.calls.map(([, j]) => (j as Job).id)).toEqual([1, 3]);
    queue.close();
  });

  it("counts capture time toward the 10 s deadline and ignores stale inference results", async () => {
    const first = Promise.withResolvers<AsrResult>();
    const run = vi.fn<(job: Job) => Promise<AsrResult>>().mockReturnValueOnce(first.promise).mockResolvedValue(result);
    const publish = vi.fn();
    const queue = new AsrQueue<Job>({ run, publish, now: Date.now });
    queue.push(job(1, 4000));
    await vi.advanceTimersByTimeAsync(6000);
    queue.push(job(2, 10_000));
    queue.push(job(3));
    first.resolve(result);
    await vi.advanceTimersByTimeAsync(0);

    expect(run.mock.calls.map(([j]) => j.id)).toEqual([1, 3]);
    expect(publish.mock.calls.map(([, j]) => (j as Job).id)).toEqual([3]);
    queue.close();
  });

  it("drops a waiting chunk that expires during the active inference", async () => {
    const first = Promise.withResolvers<AsrResult>();
    const run = vi.fn<(job: Job) => Promise<AsrResult>>().mockReturnValueOnce(first.promise).mockResolvedValue(result);
    const publish = vi.fn();
    const queue = new AsrQueue<Job>({ run, publish, now: Date.now });
    queue.push(job(1, 4000));
    await vi.advanceTimersByTimeAsync(1000);
    queue.push(job(2, 1000));
    await vi.advanceTimersByTimeAsync(9000);
    first.resolve(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.mock.calls.map(([j]) => j.id)).toEqual([1]);
    expect(publish).not.toHaveBeenCalled();
    queue.close();
  });
});

describe("the cloud ASR queue", () => {
  it("releases a ready caption after at most 3.5 s and ignores the skipped predecessor", async () => {
    const first = Promise.withResolvers<AsrResult>();
    const run = vi.fn<(job: Job) => Promise<AsrResult>>().mockReturnValueOnce(first.promise).mockResolvedValue(result);
    const publish = vi.fn();
    const cloud = createCloudEngine({ provider: "groq", apiKey: "key" }, () => "", Date.now);
    const queue = new AsrQueue<Job>({ cloud, run, publish, now: Date.now });
    queue.push(job(1));
    await vi.advanceTimersByTimeAsync(2000);
    queue.push(job(2));
    await vi.advanceTimersByTimeAsync(1499);
    expect(publish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(publish).toHaveBeenCalledExactlyOnceWith(result, expect.objectContaining({ id: 2 }));
    first.resolve(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(publish).toHaveBeenCalledTimes(1);
    queue.close();
  });
});
