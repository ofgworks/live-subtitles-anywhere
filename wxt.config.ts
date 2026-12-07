import { defineConfig } from "wxt";

// Transformers.js writes a jsDelivr URL for onnxruntime's wasm into the bundle as its default.
// We always load the wasm from the extension package (/ort/), so replace that string at build time:
// the Chrome Web Store forbids remotely hosted code, and nothing should even look like it is fetched.
const localTransformersWasm = {
  name: "extension-local-transformers-wasm",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!id.replaceAll("\\", "/").endsWith("/@huggingface/transformers/dist/transformers.web.js")) return;
    return code.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers@\$\{[^}]+\}\/dist\//g, "/ort/");
  }
};

// See https://wxt.dev/api/config.html
export default defineConfig({
  vite: () => ({
    // Use onnxruntime-web's external-wasm build, so the 21 MB wasm is not emitted twice
    resolve: { conditions: ["module", "browser", "development|production", "onnxruntime-web-use-extern-wasm"] },
    plugins: [localTransformersWasm],
    worker: { plugins: () => [localTransformersWasm] }
  }),
  manifest: {
    name: "__MSG_extName__",
    description: "__MSG_extDescription__",
    default_locale: "en",
    icons: { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png", 128: "icons/icon-128.png" },
    permissions: ["tabCapture", "offscreen", "storage", "activeTab", "scripting"],
    // Needed to inject the subtitle-file script into embedded players (iframes on other origins)
    host_permissions: ["<all_urls>"],
    // Local Whisper (transformers.js / onnxruntime-web) needs WebAssembly; all wasm is bundled, nothing remote is executed
    content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
    // Cross-origin isolation for extension pages: lets the wasm fallback use several threads (SharedArrayBuffer)
    cross_origin_embedder_policy: { value: "require-corp" },
    cross_origin_opener_policy: { value: "same-origin" },
    minimum_chrome_version: "138",
    commands: {
      "toggle-live": { suggested_key: { default: "Alt+Shift+L" }, description: "__MSG_cmdToggleLive__" }
    },
    action: {
      default_title: "__MSG_actionTitle__",
      default_icon: { 16: "icons/icon-16.png", 32: "icons/icon-32.png", 48: "icons/icon-48.png" }
    }
  }
});
