import { rmSync } from "node:fs";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { electronSimple } from "vite-plugin-electron/multi-env";

// https://vitejs.dev/config/
export default defineConfig(({ command }) => {
  rmSync("dist-electron", { force: true, recursive: true });

  const isServe = command === "serve";
  const isBuild = command === "build";
  const sourcemap = isServe || !!process.env.VSCODE_DEBUG;

  return {
    base: "./",
    clearScreen: false,
    // The whole Evolu family stays un-prebundled: their workers load via
    // `new URL(...worker)` file references that prebundling rewrites, and the
    // prebundled @evolu/common chunk emits a bare `import "kysely"` that
    // cannot resolve once kysely itself is excluded (proven live: a
    // half-excluded graph dies in vite:import-analysis before mount). Kysely
    // resolves per-instance under bun's isolated linker. Mirrors the
    // evolu-spike renderer config, proven for dev and built file:// output.
    //
    // The remaining `include` list is load-bearing: bare specifiers imported
    // from first-party/workspace source that ARE prebundled must be
    // pre-registered so dev boots without runtime dep discovery. Late
    // discovery re-optimizes deps mid-boot and the signaled full-reload never
    // reaches module workers.
    optimizeDeps: {
      exclude: [
        "@evolu/common",
        "@evolu/common/local-first",
        "@evolu/react",
        "@evolu/react-web",
        "@evolu/sqlite-wasm",
        "@evolu/web",
        "kysely",
      ],
      include: [
        // bare imports from desktop src (root-resolvable)
        "@dnd-kit/core",
        "@dnd-kit/sortable",
        "@dnd-kit/utilities",
        "effect",
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "cmdk",
      ],
    },
    plugins: [
      react(),
      tailwindcss(),
      electronSimple({
        main: {
          input: "electron/main/index.ts",
          options: {
            build: {
              minify: isBuild,
              outDir: "dist-electron/main",
              rolldownOptions: {
                // Bundle workspace (@bookmark/*) sources into the main bundle —
                // Electron's Node cannot load raw .ts entrypoints at runtime.
                // Native/runtime-resolvable packages stay external. metascraper
                // (CJS tree, main-only) is external by pattern so its whole
                // transitive tree never enters the bundle.
                external: [
                  // Evolu stays external in the main bundle so the native addon
                  // loads from the package (evolu-spike gotcha 11).
                  "@evolu/common",
                  "@evolu/nodejs",
                  "better-sqlite3",
                  "electron",
                  "effect",
                  "ws",
                  /^metascraper/u,
                ],
              },
              sourcemap,
            },
          },
        },
        preload: {
          input: "electron/preload/index.ts",
          options: {
            build: {
              minify: isBuild,
              outDir: "dist-electron/preload",
              rolldownOptions: {
                // ESM preload (sandbox: false) — keep `electron` external,
                // bundle everything else so no bare requires remain. Override
                // the plugin's default CJS output (mis-named .mjs).
                external: ["electron"],
                output: { format: "es" },
              },
              sourcemap: sourcemap ? "inline" : undefined,
            },
          },
        },
      }),
    ],
    resolve: {
      alias: {
        "@": path.join(import.meta.dirname, "src"),
      },
    },
    // Evolu's workers come bundled inside its packages (@evolu/web), which the
    // optimizeDeps excludes keep as real files; the LiveStore leader worker
    // (which needed ESM workers for top-level await) is gone.
    worker: { format: "es" },
  };
});
