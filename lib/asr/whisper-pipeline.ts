import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { LocalModel } from "../settings";

export async function prepareWhisper(
  model: LocalModel,
  ortPath: string,
  onProgress: (loaded: number, total: number) => void
): Promise<AutomaticSpeechRecognitionPipeline> {
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = typeof caches !== "undefined";
  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error("ONNX WebAssembly is unavailable.");
  wasm.wasmPaths = ortPath;
  // This dedicated worker handles inference. ORT's blob proxy is incompatible with MV3 CSP.
  wasm.proxy = false;
  // SharedArrayBuffer is only available when the extension enables cross-origin isolation.
  wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

  const modelId = `onnx-community/whisper-${model}`;
  const load = (device: "webgpu" | "wasm") => {
    const files = new Map<string, { loaded: number; total: number }>();
    return pipeline("automatic-speech-recognition", modelId, {
      device,
      // Whisper's encoder is sensitive to quantization. FP32 avoids the optional
      // WebGPU shader-f16 feature, while Q4 reduces decoder size and bandwidth.
      dtype: device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
      progress_callback(progress) {
        if (progress.status === "initiate") {
          if (!files.has(progress.file)) files.set(progress.file, { loaded: 0, total: 0 });
        } else if (progress.status === "progress") {
          const previous = files.get(progress.file);
          if (previous && progress.loaded <= previous.loaded) return;
          // Without Content-Length, Transformers reports bytes read as the total until completion.
          const total = progress.loaded < progress.total || previous?.total === progress.total ? progress.total : 0;
          files.set(progress.file, { loaded: progress.loaded, total });
        } else if (progress.status === "done") {
          const loaded = files.get(progress.file)?.loaded ?? 0;
          if (loaded) files.set(progress.file, { loaded, total: loaded });
          else files.delete(progress.file);
        } else return;
        let loaded = 0, total = 0, unknownTotal = false;
        for (const file of files.values()) {
          loaded += file.loaded;
          total += file.total;
          unknownTotal ||= !file.total;
        }
        onProgress(loaded, unknownTotal ? 0 : total);
      }
    });
  };

  try {
    const { gpu } = navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } };
    if (await gpu?.requestAdapter()) return await load("webgpu");
  } catch {
    onProgress(0, 0);
  }
  return await load("wasm");
}
