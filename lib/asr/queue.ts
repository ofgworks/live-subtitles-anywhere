import type { CloudAsrEngine } from "./cloud";
import type { AsrResult } from "./types";

export const LOCAL_LATENCY_MS = 10_000;
const STALE_WAIT_MS = 10_000;
const CLOUD_ORDER_WAIT_MS = 3500;

interface TimedJob {
  capturedAt: number; // monotonic time at the start of the audio
  queuedAt: number;
}

interface Entry<Job> {
  job: Job;
  startedAt: number;
  result?: AsrResult | null;
}

interface QueueOptions<Job> {
  cloud?: CloudAsrEngine;
  run(job: Job, signal: AbortSignal): Promise<AsrResult | null>;
  publish(result: AsrResult, job: Job): void;
  now?: () => number;
}

export class AsrQueue<Job extends TimedJob> {
  private readonly waiting: Job[] = [];
  private readonly ordered: Entry<Job>[] = [];
  private readonly controller = new AbortController();
  private readonly now: () => number;
  private active = 0;
  private lastStarted = -Infinity;
  private budgetTimer?: ReturnType<typeof setTimeout>;
  private orderTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly options: QueueOptions<Job>) {
    this.now = options.now ?? (() => performance.now());
  }

  canCut(): boolean {
    const { cloud } = this.options;
    const now = this.now();
    return !cloud || (!cloud.isBackingOff(now) && cloud.budget.available(now) - this.waiting.length >= 1);
  }

  push(job: Job): void {
    if (this.controller.signal.aborted || job.capturedAt < this.lastStarted || this.expired(job, this.now())) return;
    this.waiting.push(job);
    this.waiting.sort((a, b) => a.capturedAt - b.capturedAt);
    // Keep newer audio when inference can't keep up. The local worker gets one lookahead chunk.
    const maxWaiting = this.options.cloud ? 3 : 1;
    if (this.waiting.length > maxWaiting) this.waiting.shift();
    this.pump();
  }

  close(): void {
    this.controller.abort();
    clearTimeout(this.budgetTimer);
    clearTimeout(this.orderTimer);
    this.waiting.length = this.ordered.length = 0;
  }

  private expired(job: Job, now: number): boolean {
    return this.options.cloud
      ? now - job.queuedAt >= STALE_WAIT_MS
      : now - job.capturedAt >= LOCAL_LATENCY_MS;
  }

  private pump(): void {
    if (this.controller.signal.aborted) return;
    clearTimeout(this.budgetTimer);
    const { cloud } = this.options;
    while (this.active < (cloud ? 3 : 1) && this.waiting.length) {
      const now = this.now();
      if (cloud?.isBackingOff(now)) {
        this.waiting.length = 0;
        return;
      }
      const next = this.waiting[0]!;
      if (this.expired(next, now)) { this.waiting.shift(); continue; }
      const wait = cloud?.budget.waitMs(now) ?? 0;
      if (wait > 0) {
        this.budgetTimer = setTimeout(() => this.pump(), wait);
        return;
      }
      cloud?.budget.spend(now);
      this.waiting.shift();
      this.lastStarted = next.capturedAt;
      const entry = { job: next, startedAt: now };
      this.ordered.push(entry);
      this.active++;
      void this.run(entry);
    }
  }

  private async run(entry: Entry<Job>): Promise<void> {
    try {
      entry.result = await this.options.run(entry.job, this.controller.signal);
    } catch {
      entry.result = null;
    } finally {
      this.active--;
      this.flushResults();
      this.pump();
    }
  }

  private flushResults(): void {
    if (this.controller.signal.aborted) return;
    clearTimeout(this.orderTimer);
    while (this.ordered.length) {
      const next = this.ordered[0]!;
      const now = this.now();
      if (next.result === undefined) {
        // Preserve audio order while requests overlap, but skip a stuck predecessor once a
        // later result is ready and the predecessor has had 3.5 seconds.
        if (!this.ordered.some((entry) => entry.result)) return;
        const wait = next.startedAt + CLOUD_ORDER_WAIT_MS - now;
        if (wait > 0) {
          this.orderTimer = setTimeout(() => this.flushResults(), wait);
          return;
        }
      }
      this.ordered.shift();
      if (next.result && (this.options.cloud || !this.expired(next.job, now))) {
        this.options.publish(next.result, next.job);
      }
    }
  }
}
