import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  build: {
    minify: command === "build",
    rollupOptions: {
      // CJS preload (sandbox: true) — keep `electron` external,
      // bundle everything else so no bare requires remain.
      external: ["electron"],
      output: {
        chunkFileNames: "[name].cjs",
        codeSplitting: false,
        entryFileNames: "preload.cjs",
        format: "cjs",
      },
    },
    sourcemap:
      command === "serve" || Boolean(process.env.VSCODE_DEBUG)
        ? "inline"
        : false,
  },
}));
