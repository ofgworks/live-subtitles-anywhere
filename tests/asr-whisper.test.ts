import { env, pipeline } from "@huggingface/transformers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareWhisper } from "../lib/asr/whisper-pipeline";

vi.mock("@huggingface/transformers", () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: vi.fn()
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const ort = "chrome-extension://test/ort/";

describe("the local Whisper pipeline", () => {
  it("uses the multilingual model, packaged ORT, browser cache and GPU dtypes", async () => {
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({}) } });
    vi.stubGlobal("caches", {});
    const progress = vi.fn();
    await prepareWhisper("base", ort, progress);
    expect(pipeline).toHaveBeenCalledExactlyOnceWith("automatic-speech-recognition", "onnx-community/whisper-base", {
      device: "webgpu",
      dtype: { encoder_model: "fp32", decoder_model_merged: "q4" },
      progress_callback: expect.any(Function)
    });
    expect(env.allowLocalModels).toBe(false);
    expect(env.allowRemoteModels).toBe(true);
    expect(env.useBrowserCache).toBe(true);
    expect(env.backends.onnx.wasm).toMatchObject({ wasmPaths: ort, numThreads: 1, proxy: false });
  });

  it("falls back to q8 WASM if WebGPU preparation fails", async () => {
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({}) } });
    vi.mocked(pipeline).mockRejectedValueOnce(new Error("GPU failed"));
    await prepareWhisper("small", ort, vi.fn());
    expect(pipeline).toHaveBeenCalledTimes(2);
    expect(pipeline).toHaveBeenLastCalledWith("automatic-speech-recognition", "onnx-community/whisper-small",
      expect.objectContaining({ device: "wasm", dtype: "q8" }));
  });

  it("goes straight to WASM when no GPU adapter is available", async () => {
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => null } });
    await prepareWhisper("tiny", ort, vi.fn());
    expect(pipeline).toHaveBeenCalledExactlyOnceWith("automatic-speech-recognition", "onnx-community/whisper-tiny",
      expect.objectContaining({ device: "wasm", dtype: "q8" }));
  });

  it("enables up to four WASM threads in a cross-origin isolated worker", async () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 12 });
    vi.stubGlobal("crossOriginIsolated", true);
    await prepareWhisper("tiny", ort, vi.fn());
    expect(env.backends.onnx.wasm?.numThreads).toBe(4);
  });

  it("reports unknown file sizes until the download completes", async () => {
    vi.stubGlobal("navigator", {});
    const progress = vi.fn();
    await prepareWhisper("tiny", ort, progress);
    const callback = vi.mocked(pipeline).mock.calls[0]?.[2]?.progress_callback;
    const file = { file: "onnx/encoder_model_quantized.onnx", name: "onnx-community/whisper-tiny" };
    callback?.({ ...file, status: "initiate" });
    callback?.({ ...file, status: "progress", loaded: 50, total: 50, progress: 100 });
    expect(progress).toHaveBeenLastCalledWith(50, 0);
    callback?.({ ...file, status: "done" });
    expect(progress).toHaveBeenLastCalledWith(50, 50);
  });
});
