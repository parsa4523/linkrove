import { defineConfig } from "vite";

// Runtime packages kept external in the main bundle (native addons, Evolu's
// native sqlite loader, effect, ws, and metascraper's CJS/re2 tree). Shared
// with forge.config.ts so the packager copies the exact same closure.
export const MAIN_EXTERNAL_PACKAGES = [
  "@evolu/common",
  "@evolu/nodejs",
  "@evolu/sqlite-wasm",
  "better-sqlite3",
  "effect",
  "metascraper",
  "metascraper-description",
  "metascraper-image",
  "metascraper-logo-favicon",
  "metascraper-title",
  "ws",
] as const;

export default defineConfig(({ command }) => ({
  build: {
    lib: {
      entry: "electron/main/index.ts",
      fileName: () => "main.js",
      formats: ["es"],
    },
    minify: command === "build",
    rollupOptions: {
      // Bundle workspace (@linkrove/*) sources into the main bundle —
      // Electron's Node cannot load raw .ts entrypoints at runtime.
      // Native/runtime-resolvable packages stay external. metascraper
      // (CJS tree, main-only) is external by pattern so its whole
      // transitive tree never enters the bundle.
      external: [...MAIN_EXTERNAL_PACKAGES, "electron", /^metascraper/u],
      output: {
        // Bundled CJS packages (e.g. bonjour-service) call require() for Node
        // builtins inside our ESM main bundle.
        banner:
          'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
      },
    },
    sourcemap: command === "serve" || Boolean(process.env.VSCODE_DEBUG),
  },
}));
