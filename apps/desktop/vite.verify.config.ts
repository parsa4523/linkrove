// Throwaway verification config: renderer-only (no electron plugin), own port
// + dep cache, so the optimizeDeps fix can be validated without touching the
// running dev server. Delete after use.
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import config from "./vite.config.ts";

export default defineConfig(async (env) => {
  // The base config's electron plugin spawns Electron and exits the server, so
  // the verification instance runs renderer-only with the same optimizeDeps.
  const base = await config(env);
  const baseConfig = base as {
    optimizeDeps?: Record<string, unknown>;
    resolve?: { alias?: Record<string, string> };
  };

  return defineConfig({
    clearScreen: false,
    optimizeDeps: baseConfig.optimizeDeps,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: path.join(import.meta.dirname, "src")
        ? { "@": path.join(import.meta.dirname, "src") }
        : baseConfig.resolve?.alias,
    },
    server: { port: 5199, strictPort: true },
    worker: { format: "es" },
  });
});
