import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  build: {
    minify: command === "build",
    rollupOptions: {
      // ESM preload (sandbox: false) — keep `electron` external,
      // bundle everything else so no bare requires remain.
      external: ["electron"],
      output: {
        chunkFileNames: "[name].mjs",
        codeSplitting: false,
        entryFileNames: "preload.mjs",
        format: "es",
      },
    },
    sourcemap:
      command === "serve" || Boolean(process.env.VSCODE_DEBUG)
        ? "inline"
        : false,
  },
}));
