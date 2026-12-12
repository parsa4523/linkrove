import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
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
      "@base-ui/react/alert-dialog",
      "@base-ui/react/context-menu",
      "@base-ui/react/menu",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
      "cmdk",
      "effect",
      "lucide-react",
      "motion/react",
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-dev-runtime",
      "react/jsx-runtime",
      "tailwind-variants",
      "uqr",
    ],
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.join(import.meta.dirname, "src"),
    },
    // Forge's Vite plugin defaults preserveSymlinks: true, which breaks
    // transitive dep resolution (e.g. motion -> framer-motion) under Bun's
    // isolated .bun store symlinks.
    preserveSymlinks: false,
  },
  // Evolu's workers come bundled inside its packages (@evolu/web), which the
  // optimizeDeps excludes keep as real files (they need ESM workers for
  // top-level await).
  worker: { format: "es" },
});
