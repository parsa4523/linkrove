import { rmSync } from "node:fs";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { electronSimple } from "vite-plugin-electron/multi-env";
import { notBundle } from "vite-plugin-electron/plugin";

import pkg from "./package.json";

const external = Object.keys(
  "dependencies" in pkg ? (pkg.dependencies as Record<string, string>) : {}
);

// https://vitejs.dev/config/
export default defineConfig(({ command }) => {
  rmSync("dist-electron", { force: true, recursive: true });

  const isServe = command === "serve";
  const isBuild = command === "build";
  const sourcemap = isServe || !!process.env.VSCODE_DEBUG;

  return {
    clearScreen: false,
    // LiveStore ships wa-sqlite as a wasm loader that must not be pre-bundled.
    optimizeDeps: { exclude: ["@livestore/wa-sqlite"] },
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
                external,
              },
              sourcemap,
            },
          },
          plugins: [notBundle()],
        },
        preload: {
          input: "electron/preload/index.ts",
          options: {
            build: {
              minify: isBuild,
              outDir: "dist-electron/preload",
              rolldownOptions: {
                external,
              },
              sourcemap: sourcemap ? "inline" : undefined,
            },
          },
          plugins: [notBundle()],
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
