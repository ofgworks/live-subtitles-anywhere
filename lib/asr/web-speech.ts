// Chrome's on-device SpeechRecognition fed with the captured tab audio track. Owner: F (see ARAYUZ.md).
//
// Verified facts (checked 2026-12-07):
// - SpeechRecognition.start(audioTrack: MediaStreamTrack) shipped in Chrome 135 (MDN browser-compat-data api.SpeechRecognition.start.audioTrack = 135;
//   blink-dev "Intent to Ship: Add MediaStreamTrack support to the Web Speech API" https://groups.google.com/a/chromium.org/g/blink-dev/c/4ibjEVQ-i0s).
//   It throws InvalidStateError when the track is not kind "audio" / readyState "live".
//   https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/start
//   https://webaudio.github.io/web-speech-api/ (WebIDL: start(MediaStreamTrack audioTrack))
//   MDN notes the audio must actually be playing for recognition to happen.
// - On-device recognition (Chrome 139): `recognition.processLocally = true`, static
//   `SpeechRecognition.available({langs, processLocally})` -> "unavailable" | "downloadable" | "downloading" | "available",
//   `SpeechRecognition.install({langs, processLocally})` -> Promise<boolean>. Until install() is called for a language, available()
//   reports "downloadable" even if the pack exists. If start() runs with processLocally:true and the pack is missing, an error event
//   "service-not-allowed" (Chrome has also shown "language-not-supported") fires. Chrome 150 adds a `quality` option (not used here).
//   https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/available_static
//   https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally
//   https://github.com/mdn/browser-compat-data/blob/main/api/SpeechRecognition.json (available/install/processLocally = Chrome 139)
//   Access is gated by the `on-device-speech-recognition` Permissions-Policy; blocked -> "unavailable".
// - continuous / interimResults: supported since Chrome 33. Errors: "no-speech", "language-not-supported", "not-allowed".
// - PRIVACY: with processLocally:false the spec says "user speech data might be sent to a remote server" (Chrome sends it to Google).
//   https://webaudio.github.io/web-speech-api/ This engine ALWAYS sets processLocally=true and never falls back to remote;
//   if the pack cannot be installed, prepare() throws and the caller should use local Whisper.
// - UNVERIFIED (no official statement found): behaviour inside an offscreen document and whether a mic permission prompt appears when a track
//   is passed. Offscreen documents cannot show permission prompts; with a track passed the mic should not be needed, but test it by hand.
//   If not-allowed is reported, this engine throws and the caller must fall back.
import type { StreamAsrEngine } from "./types";

type Status = "unavailable" | "downloadable" | "downloading" | "available";
interface RecOptions { langs: string[]; processLocally: boolean }
interface RecAlternative { transcript: string }
interface RecResult { isFinal: boolean; 0: RecAlternative; length: number }
interface RecEvent { resultIndex: number; results: ArrayLike<RecResult> & { length: number } }
interface RecErrorEvent { error: string; message?: string }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: RecErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}
interface RecCtor {
  new (): Recognition;
  available?: (o: RecOptions) => Promise<Status>;
  install?: (o: RecOptions) => Promise<boolean>;
}

const LANG_MAP: Record<string, string> = {
  en: "en-US", tr: "tr-TR", ar: "ar-SA", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT", pt: "pt-BR", ru: "ru-RU",
  ja: "ja-JP", ko: "ko-KR", zh: "zh-CN", hi: "hi-IN", nl: "nl-NL", pl: "pl-PL", uk: "uk-UA", fa: "fa-IR", id: "id-ID", sv: "sv-SE"
};

export function toBcp47(lang: string): string {
  if (!lang || lang === "auto") return "en-US";
  if (lang.includes("-")) return lang;
  return LANG_MAP[lang.toLowerCase()] ?? lang;
}

function getCtor(): RecCtor | undefined {
  const g = globalThis as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition;
}

// Track input arrived in Chrome 135 and on-device (available/install/processLocally) in 139; the latter is a feature-detectable proxy
// for the former because start() has no detectable parameter.
export function webSpeechSupported(): boolean {
  const C = getCtor();
  if (!C) return false;
  return typeof C.available === "function" && typeof C.install === "function" && "processLocally" in C.prototype;
}

const MAX_RESTARTS_PER_MIN = 5;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8000;

export function createWebSpeechEngine(): StreamAsrEngine {
  let stopped = true;
  let rec: Recognition | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settle: { resolve: () => void; reject: (e: Error) => void } | null = null;

  function finish(err?: Error): void {
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
    const s = settle;
    settle = null;
    if (s) { if (err) s.reject(err); else s.resolve(); }
  }

  function halt(): void {
    const r = rec;
    rec = null;
    if (r) { try { r.stop(); } catch { /* already stopped */ } }
    finish();
  }

  return {
    kind: "stream",

    async prepare(lang, onProgress) {
      const C = getCtor();
      if (!C || !C.available || !C.install) throw new Error("Chrome on-device speech recognition is not available in this browser (needs Chrome 139+).");
      const opts: RecOptions = { langs: [toBcp47(lang)], processLocally: true };
      let status: Status;
      try { status = await C.available(opts); } catch (e) {
        throw new Error(`Chrome speech availability check failed: ${(e as Error).message}`, { cause: e });
      }
      if (status === "available") return;
      if (status === "unavailable") throw new Error(`On-device speech recognition does not support ${opts.langs[0]}.`);
      // downloadable | downloading: install() is idempotent and resolves when the pack is ready.
      onProgress?.(0, 0);
      let ok: boolean;
      try { ok = await C.install(opts); } catch (e) {
        throw new Error(`Speech language pack install failed for ${opts.langs[0]}: ${(e as Error).message}`, { cause: e });
      }
      if (!ok) throw new Error(`Speech language pack for ${opts.langs[0]} could not be installed.`);
      onProgress?.(1, 1);
    },

    // The returned promise stays pending while recognition runs: it resolves after stop() and rejects on a fatal error.
    start(track, lang, onText) {
      const C = getCtor();
      if (!C) return Promise.reject(new Error("SpeechRecognition is not available."));
      halt();
      stopped = false;
      const bcp = toBcp47(lang);
      let segBase = 0;
      let restartTimes: number[] = [];
      let failures = 0;

      return new Promise<void>((resolve, reject) => {
        settle = { resolve, reject };

        const launch = (): void => {
          if (stopped) return;
          const r = new C();
          rec = r;
          r.lang = bcp;
          r.continuous = true;
          r.interimResults = true;
          r.maxAlternatives = 1;
          r.processLocally = true; // never send audio to a remote service
          let seen = 0;

          r.onresult = (e) => {
            failures = 0;
            for (let i = e.resultIndex; i < e.results.length; i++) {
              const res = e.results[i];
              if (!res) continue;
              const text = res[0]?.transcript?.trim() ?? "";
              if (text) onText(segBase + i, text, res.isFinal);
            }
            seen = Math.max(seen, e.results.length);
          };
          r.onerror = (e) => {
            switch (e.error) {
              case "no-speech":
              case "aborted":
              case "network": // transient; onend schedules the retry
                return;
              case "not-allowed":
              case "service-not-allowed":
                finish(new Error(`Speech recognition is not allowed (${e.error}). The page may need microphone permission or the language pack is missing.`));
                return;
              case "language-not-supported":
                finish(new Error(`Speech recognition does not support language ${bcp}.`));
                return;
              default:
                finish(new Error(`Speech recognition error: ${e.error}${e.message ? ` (${e.message})` : ""}`));
            }
          };
          r.onend = () => {
            if (stopped || rec !== r) return;
            segBase += seen;
            const now = Date.now();
            restartTimes = restartTimes.filter((t) => now - t < 60_000);
            let delay = Math.min(BASE_DELAY_MS * 2 ** failures, MAX_DELAY_MS);
            if (restartTimes.length >= MAX_RESTARTS_PER_MIN) delay = Math.max(delay, 60_000 - (now - (restartTimes[0] ?? now)));
            failures++;
            restartTimes.push(now + delay);
            timer = setTimeout(() => { timer = null; launch(); }, delay);
          };

          try { r.start(track); } catch (e) {
            finish(new Error(`Could not start speech recognition: ${(e as Error).message}`));
          }
        };
        launch();
      });
    },

    stop: halt
  };
}
