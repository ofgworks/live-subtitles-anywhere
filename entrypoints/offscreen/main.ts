import { browser } from "wxt/browser";
import { CloudAsrError } from "@/lib/asr/cloud";
import { translateLiveText } from "@/lib/asr/live-translation";
import { createLocalWhisperEngine } from "@/lib/asr/local-whisper";
import { AsrQueue, LOCAL_LATENCY_MS } from "@/lib/asr/queue";
import { selectAsrEngine, type EngineSelection } from "@/lib/asr/select";
import type { AsrResult } from "@/lib/asr/types";
import { Chunker, type Chunk } from "@/lib/chunker";
import { filterWhisperText } from "@/lib/hallucination";
import {
  sendToBackground, type LiveTextMessage, type LiveTime, type LiveTiming,
  type ModelProgressMessage, type OffscreenMessage
} from "@/lib/messages";
import { LEARN_DEFAULTS, LIVE_DEFAULTS, type LearnSettings, type LiveSettings } from "@/lib/settings";
import { downsample } from "@/lib/wav";

const SILENCE_RMS = 0.012;
const JUMP_TOLERANCE = 0.75;
const TIME_QUERY_MS = 750;
const TRANSLATION_WAIT_MS = 3500;
const LOCAL_CHUNK = { minSec: 1.25, maxSec: 2.5 };

interface Job {
  chunk: Chunk;
  rate: number;
  lang: string;
  timing: LiveTiming | null;
  capturedAt: number;
  queuedAt: number;
}
interface Run {
  selection: EngineSelection;
  queue?: AsrQueue<Job>;
  chunker?: Chunker;
  chunkStart?: Promise<LiveTime | null>;
  clearInterim?: () => void;
  lastText: string;
  lastTiming: LiveTiming | null;
  errorShown: boolean;
  issued: number;
  lastUntimed: number;
}
interface StreamLine { segmentId: number; final: boolean }
type SubtitleMessage = Extract<LiveTextMessage, { type: "subtitle" }> & Partial<StreamLine>;

let stream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;
let output: GainNode | null = null;
let muted = false, boost = 1;
let captureId = 0;
let nextSegmentId = 0;
let current: Run | null = null;
let settings: LiveSettings = LIVE_DEFAULTS, learn: LearnSettings = LEARN_DEFAULTS;

browser.runtime.onMessage.addListener((msg: OffscreenMessage | { target?: undefined }) => {
  if (msg.target !== "offscreen") return;
  switch (msg.type) {
    case "start":
      void startCapture(msg.streamId, msg.settings, msg.learn);
      break;
    case "stop":
      stopCapture();
      break;
    case "output":
      muted = msg.muted;
      if (output) output.gain.value = muted ? 0 : 1;
      break;
    case "settings":
      updateSettings(msg.settings, msg.learn);
      break;
  }
});

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function send(msg: LiveTextMessage | SubtitleMessage): void {
  void sendToBackground(msg).catch(() => {});
}

function within<T>(pending: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    const settle = (value: T) => { clearTimeout(timer); resolve(value); };
    void pending.then(settle, () => settle(fallback));
  });
}

function queryTime(from: number | null): Promise<LiveTime | null> {
  return within(sendToBackground<LiveTime | null>({ type: "live-time-query", from }), TIME_QUERY_MS, null);
}

async function startCapture(streamId: string, initialSettings: LiveSettings, initialLearn: LearnSettings) {
  stopCapture();
  settings = initialSettings;
  learn = initialLearn;
  const id = captureId;
  let captured: MediaStream;
  try {
    captured = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } } as MediaTrackConstraints,
      video: false
    });
  } catch (error) {
    if (id === captureId) send({ type: "error", text: "Could not capture tab audio: " + errorText(error) });
    return;
  }
  if (id !== captureId) {
    captured.getTracks().forEach((track) => track.stop());
    return;
  }
  stream = captured;

  try {
    await setUpAudio(captured, id);
  } catch (error) {
    if (id !== captureId) return;
    stopCapture();
    send({ type: "error", text: "Could not process the tab's audio: " + errorText(error) });
    return;
  }
  if (id === captureId) startEngine();
}

async function setUpAudio(stream: MediaStream, id: number) {
  const ctx = audioCtx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  output = ctx.createGain();
  output.gain.value = muted ? 0 : 1;
  source.connect(output).connect(ctx.destination);

  await ctx.audioWorklet.addModule(browser.runtime.getURL("/pcm-worklet.js"));
  if (id !== captureId) return;
  const tap = new AudioWorkletNode(ctx, "pcm-tap", { numberOfInputs: 1, numberOfOutputs: 1 });
  const silentOutput = ctx.createGain();
  silentOutput.gain.value = 0;
  source.connect(tap).connect(silentOutput).connect(ctx.destination);
  tap.port.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; endedAt: number }>) => {
    if (id !== captureId || !current) return;
    // Keep the audio-thread timestamp if this message sat in the offscreen event queue.
    const endedAt = performance.now() - Math.max(0, ctx.currentTime - data.endedAt) * 1000;
    onBlock(current, data.samples, ctx.sampleRate, endedAt);
  };
}

function stopCapture(): void {
  captureId++;
  stopEngine();
  stream?.getTracks().forEach((track) => track.stop());
  void audioCtx?.close().catch(() => {});
  stream = audioCtx = output = null;
  muted = false;
  boost = 1;
}

function stopEngine(): void {
  const run = current;
  current = null;
  if (!run) return;
  run.clearInterim?.();
  run.queue?.close();
  if (run.selection.engine.kind === "chunk") run.selection.engine.dispose();
  else run.selection.engine.stop();
}

function updateSettings(next: LiveSettings, nextLearn: LearnSettings): void {
  const provider = current?.selection.provider;
  const restart = next.provider !== settings.provider
    || ((provider === "groq" || provider === "openai") && next.apiKey !== settings.apiKey)
    || (next.provider === "browser" && next.sourceLang !== settings.sourceLang)
    || (provider === "local" && nextLearn.localModel !== learn.localModel);
  settings = next;
  learn = nextLearn;
  if (restart && current) startEngine();
}

function browserFallback(): void {
  send({ type: "status", text: "On-device browser speech recognition is unavailable. Using local Whisper." });
}

function startEngine(forceLocal = false): void {
  stopEngine();
  const rate = audioCtx?.sampleRate;
  const track = stream?.getAudioTracks()[0];
  if (!rate || !track) return;

  const selection: EngineSelection = forceLocal
    ? { provider: "local", engine: createLocalWhisperEngine(learn.localModel) }
    : selectAsrEngine(settings, learn.localModel, () => current?.lastText ?? "", browserFallback);
  const run: Run = { selection, lastText: "", lastTiming: null, errorShown: false, issued: 0, lastUntimed: 0 };
  current = run;
  boost = 1;
  void prepareEngine(run, rate, track);
}

function modelProgress(run: Run, what: string) {
  let loaded = 0, total = 0, lastUpdate = -Infinity;
  function report(done: boolean, error?: string) {
    const msg: ModelProgressMessage = { type: "model-progress", what, loaded, total, done, error };
    if (current === run) void browser.runtime.sendMessage(msg).catch(() => {});
  }
  report(false);
  return {
    update(bytes: number, size: number) {
      const reset = bytes < loaded;
      loaded = bytes;
      total = size;
      const now = performance.now();
      if (!reset && now - lastUpdate < 100) return;
      lastUpdate = now;
      report(false);
    },
    done: (error?: string) => report(true, error)
  };
}

async function prepareEngine(run: Run, rate: number, track: MediaStreamTrack): Promise<void> {
  const { selection } = run;
  if (selection.provider === "browser") {
    const lang = settings.sourceLang;
    const progress = modelProgress(run, "browser-speech");
    const fallback = (error: unknown) => {
      if (current !== run) return;
      progress.done(errorText(error));
      browserFallback();
      startEngine(true);
    };
    try {
      await selection.engine.prepare(lang, progress.update);
      if (current !== run) return;
      progress.done();
      void selection.engine.start(track, lang, streamListener(run, lang)).catch(fallback);
    } catch (error) {
      fallback(error);
    }
    return;
  }

  const progress = selection.provider === "local" ? modelProgress(run, "whisper-" + learn.localModel) : undefined;
  try {
    await selection.engine.prepare(progress?.update);
  } catch (error) {
    if (current !== run) return;
    progress?.done(errorText(error));
    selection.engine.dispose();
    send({ type: "error", text: "Could not load the speech recognition model: " + errorText(error) });
    return;
  }
  if (current !== run) return;
  progress?.done();
  // Shorter local chunks leave more of the live latency budget for single-threaded WASM inference.
  run.chunker = new Chunker({
    sampleRate: rate,
    silenceRms: SILENCE_RMS,
    ...(selection.provider === "local" && LOCAL_CHUNK)
  });
  run.queue = new AsrQueue({
    cloud: selection.provider === "local" ? undefined : selection.engine,
    run: (job, signal) => transcribe(run, job, signal),
    publish: (result, job) => processTranscription(run, result, job)
  });
}

function onBlock(run: Run, block: Float32Array, rate: number, endedAt: number): void {
  if (!run.chunker || !run.queue) return;
  if (boost !== 1) for (let i = 0; i < block.length; i++) block[i]! *= boost;
  if (!run.chunker.started) run.chunkStart = queryTime(null);
  const chunk = run.chunker.push(block, run.queue.canCut());
  if (!chunk) return;
  const start = run.chunkStart;
  run.chunkStart = undefined;
  void finishChunk(run, chunk, rate, start, endedAt);
}

async function finishChunk(
  run: Run, chunk: Chunk, rate: number, start: Promise<LiveTime | null> | undefined, endedAt: number
): Promise<void> {
  const capturedAt = endedAt - chunk.seconds * 1000;
  const lang = settings.sourceLang;
  const first = await start;
  if (current !== run) return;
  boost = first ? Math.min(20, 1 / Math.max(0.05, first.volume)) : 1;
  let timing: LiveTiming | null = null;
  if (first) {
    const last = await queryTime(first.t);
    if (current !== run || !last || last.videoKey !== first.videoKey || first.paused || last.paused || last.covered) return;
    const length = chunk.seconds * first.rate;
    if (Math.abs(last.t - first.t - length) > JUMP_TOLERANCE) return;
    timing = { videoKey: first.videoKey, start: first.t, end: first.t + length };
  }
  if (chunk.loud) run.queue?.push({ chunk, rate, lang, timing, capturedAt, queuedAt: endedAt });
  else if (timing) send({ type: "live-covered", timing });
}

async function transcribe(run: Run, job: Job, signal: AbortSignal): Promise<AsrResult | null> {
  const { engine } = run.selection;
  if (engine.kind !== "chunk") return null;
  try {
    const result = await engine.transcribe(downsample(job.chunk.samples, job.rate), job.lang, signal);
    run.errorShown = false;
    return result;
  } catch (error) {
    if (current !== run || signal.aborted) return null;
    if (error instanceof CloudAsrError) {
      if (error.report) send({ type: "error", text: error.message });
      if (error.status === 401) {
        stopEngine();
        void sendToBackground({ type: "stop" }).catch(() => {});
      }
    } else if (!run.errorShown) {
      send({ type: "error", text: errorText(error) });
      run.errorShown = true;
    }
    return null;
  }
}

function processTranscription(run: Run, result: AsrResult, job: Job): void {
  const { timing } = job;
  const consecutive = timing && run.lastTiming
    ? timing.videoKey === run.lastTiming.videoKey && Math.abs(timing.start - run.lastTiming.end) <= JUMP_TOLERANCE
    : timing === run.lastTiming;
  const text = filterWhisperText(result.text, consecutive ? run.lastText : "");
  run.lastTiming = timing;
  if (!text) {
    if (!consecutive) run.lastText = "";
    if (timing) send({ type: "live-covered", timing });
    return;
  }
  run.lastText = text;
  const sourceLang = result.lang ?? (job.lang !== "auto" ? job.lang : undefined);
  const deadline = run.selection.provider === "local" ? job.capturedAt + LOCAL_LATENCY_MS : Infinity;
  void publishSubtitle(run, text, timing, sourceLang, ++run.issued, deadline);
}

function streamListener(run: Run, language: string) {
  let currentSegment = -1, finalized = false, segmentId = 0, sequence = 0;
  let first: Promise<LiveTime | null> | undefined;
  let firstAt = 0, lastInterim = "";
  const lang = language === "auto" ? undefined : language;
  const clearInterim = () => {
    if (!lastInterim) return;
    lastInterim = "";
    send({ type: "subtitle", source: "", translated: null, lang: settings.targetLang, timing: null, segmentId, final: true });
  };
  run.clearInterim = clearInterim;

  return (segment: number, raw: string, final: boolean) => {
    if (current !== run || segment < currentSegment || (segment === currentSegment && finalized)) return;
    if (segment !== currentSegment) {
      currentSegment = segment;
      segmentId = ++nextSegmentId;
      sequence = ++run.issued;
      first = queryTime(null);
      firstAt = performance.now();
      lastInterim = "";
    }
    const text = filterWhisperText(raw, run.lastText);
    const info: StreamLine = { segmentId, final };
    if (!final) {
      if (text !== lastInterim) {
        lastInterim = text;
        run.lastUntimed = sequence;
        send({ type: "subtitle", source: text, translated: null, lang: settings.targetLang, timing: null, ...info });
      }
      return;
    }

    finalized = true;
    if (!text) {
      clearInterim();
      return;
    }
    run.lastText = text;
    const finalSequence = sequence;
    const elapsed = (performance.now() - firstAt) / 1000;
    void streamTiming(first, elapsed).then((timing) => {
      if (current !== run) return;
      void publishSubtitle(run, text, timing, lang, finalSequence, Infinity, info).then(() => {
        if (segmentId === info.segmentId) lastInterim = "";
      });
    });
  };
}

async function streamTiming(first: Promise<LiveTime | null> | undefined, elapsed: number): Promise<LiveTiming | null> {
  const [start, end] = await Promise.all([first, queryTime(null)]);
  if (!start || !end || start.paused || end.paused || start.videoKey !== end.videoKey) return null;
  if (Math.abs(end.t - start.t - elapsed * start.rate) > JUMP_TOLERANCE) return null;
  // SpeechRecognition has no word timestamps. Conservatively include the audio before the first interim.
  const approximateStart = Math.max(0, start.t - start.rate);
  return end.t > approximateStart ? { videoKey: end.videoKey, start: approximateStart, end: end.t } : null;
}

async function publishSubtitle(
  run: Run, text: string, timing: LiveTiming | null, sourceLang: string | undefined, sequence: number,
  deadline: number, segment?: StreamLine
): Promise<void> {
  const lang = settings.targetLang;
  const learning = learn;
  const availableMs = deadline - performance.now();
  if (availableMs <= 0) return;
  // Reserve a little time to publish the original when translation reaches the deadline.
  const wait = Math.min(TRANSLATION_WAIT_MS, availableMs - 50);
  const translated = wait > 0
    ? await within(translateLiveText(text, sourceLang, settings, learning), wait, null)
    : null;
  if (current !== run || performance.now() >= deadline || (!timing && sequence < run.lastUntimed)) return;
  if (!timing) run.lastUntimed = sequence;
  const applicable = settings.targetLang === lang && learn.displayMode !== "original" && learn.translator === learning.translator;
  send({ type: "subtitle", source: text, translated: applicable ? translated : null, lang: settings.targetLang, timing, ...segment });
}
