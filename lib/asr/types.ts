// Speech-to-text engine contract (shared). The offscreen document picks one by provider.

export interface AsrResult {
  text: string;
  lang?: string; // detected language code, when the engine knows it
}

// Chunk engines get short 16 kHz mono PCM pieces cut at pauses by the Chunker (local Whisper, Groq, OpenAI).
export interface ChunkAsrEngine {
  kind: "chunk";
  // Download/compile models etc. onProgress: bytes so far / total (0 when unknown).
  prepare(onProgress?: (loaded: number, total: number) => void): Promise<void>;
  transcribe(pcm16k: Float32Array, lang: string /* "auto" or code */, signal?: AbortSignal): Promise<AsrResult>;
  dispose(): void;
}

// Stream engines consume the captured audio track directly (Chrome SpeechRecognition).
// onText: `final` lines are kept; interim ones may be replaced by the next call with the same segment id.
export interface StreamAsrEngine {
  kind: "stream";
  prepare(lang: string, onProgress?: (loaded: number, total: number) => void): Promise<void>;
  start(track: MediaStreamTrack, lang: string, onText: (segment: number, text: string, final: boolean) => void): Promise<void>;
  stop(): void;
}

export type AsrEngine = ChunkAsrEngine | StreamAsrEngine;
