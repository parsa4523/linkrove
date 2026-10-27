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
    clearScreen: false,
    // LiveStore ships wa-sqlite as a wasm loader that must not be pre-bundled.
    //
    // The `include` list is load-bearing: vite's dep scanner only registers the
    // bare specifiers it finds (`@livestore/common`, `effect`, …), so subpath
    // imports like `@livestore/utils/effect` or `@livestore/common/leader-thread`
    // otherwise get served as raw `/@fs` source. That splits the browser graph
    // into two live Effect instances — the bundled one inside the optimized
    // chunks (which builds LiveStore's schemas) and the raw one (which runs the
    // RPC server that decodes payloads built from those schemas). The mismatch
    // surfaces as nonsense decode failures like "Expected an integer" for a
    // perfectly valid `seqNum: { global: 0 }` and wa-sqlite "bad parameter"
    // errors. Including the subpaths keeps every Effect import in one chunk
    // family.
    optimizeDeps: {
      exclude: ["@livestore/wa-sqlite"],
      include: [
        "@livestore/common/leader-thread",
        "@livestore/common/sql-queries",
        "@livestore/sqlite-wasm/browser",
        "@livestore/sqlite-wasm/load-wasm",
        "@livestore/utils",
        "@livestore/utils/effect",
        "@livestore/utils/effect/browser",
        "@livestore/utils/nanoid",
        "@livestore/webmesh",
        "@livestore/webmesh/worker",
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
                // Native/runtime-resolvable packages stay external.
                external: ["better-sqlite3", "electron", "effect", "ws"],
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
    // LiveStore's leader worker uses top-level await, so workers must be ESM.
    worker: { format: "es" },
  };
});
