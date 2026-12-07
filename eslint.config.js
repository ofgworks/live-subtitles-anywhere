// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: [".output/", ".wxt/", "node_modules/", "e2e/.ext/", "e2e/out/", "public/ort/", "store/images/_tools/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // `catch {}` is used on purpose for best-effort calls (a closed tab, a missing offscreen document)
      "no-empty": ["error", { allowEmptyCatch: true }]
    }
  },
  {
    // Runs in the AudioWorklet scope, not a window
    files: ["public/pcm-worklet.js"],
    languageOptions: { globals: { AudioWorkletProcessor: "readonly", registerProcessor: "readonly" } }
  },
  {
    // End-to-end scripts run in Node (puppeteer)
    files: ["e2e/**/*.mjs", "e2e/**/*.js"],
    languageOptions: { globals: { process: "readonly", console: "readonly", URL: "readonly", Buffer: "readonly", setTimeout: "readonly", clearTimeout: "readonly", __dirname: "readonly", fetch: "readonly", document: "readonly", window: "readonly", chrome: "readonly", navigator: "readonly", location: "readonly", getComputedStyle: "readonly", HTMLElement: "readonly", Event: "readonly", KeyboardEvent: "readonly", MouseEvent: "readonly" } }
  }
);
