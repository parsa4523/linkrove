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
    // LiveStore ships wa-sqlite as a wasm loader that must not be pre-bundled
    // (docs-mandated exclusion; the package must be a direct dependency so
    // the exclusion resolves from the config root).
    //
    // The `include` list is load-bearing: every bare specifier imported from
    // first-party/workspace source must be pre-registered so dev boots without
    // runtime dep discovery. Late discovery re-optimizes deps mid-boot and the
    // signaled full-reload never reaches module workers — realms keep dep URLs
    // from superseded optimize passes, splitting Effect/Schema instances
    // across realms ("Expected an integer at seqNum.global"). Bare imports
    // from inside node_modules dists need no entries. rolldown-vite resolves
    // include entries from the config root, so packages without a root-level
    // symlink (bun isolated linker keeps them as siblings inside
    // node_modules/.bun instance dirs) are reached via `parent > child`, which
    // resolves the child from the parent package's directory — one canonical
    // parent per subpath (duplicate parents create redundant dep entries).
    optimizeDeps: {
      exclude: ["@livestore/wa-sqlite"],
      include: [
        // bare imports from desktop src (root-resolvable)
        "@dnd-kit/core",
        "@dnd-kit/sortable",
        "@dnd-kit/utilities",
        "@livestore/react",
        "@livestore/adapter-web",
        "@livestore/adapter-web/worker",
        "@livestore/livestore",
        "effect",
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "cmdk",
        "fractional-indexing",
        // @livestore/common has no root-level symlink → resolve via
        // adapter-web's sibling. One canonical parent per subpath (duplicate
        // parents create redundant dep entries).
        "@livestore/adapter-web > @livestore/common",
        "@livestore/adapter-web > @livestore/common/schema",
        "@livestore/adapter-web > @livestore/common/sync",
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
    // LiveStore's leader worker uses top-level await, so workers must be ESM.
    worker: { format: "es" },
  };
});
