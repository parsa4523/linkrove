import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Mirrors examples/react-electron: keep Evolu packages un-prebundled so their
// worker new URL() references resolve to real files.
export default defineConfig({
  base: "./",
  clearScreen: false,
  optimizeDeps: {
    exclude: ["@evolu/sqlite-wasm", "kysely", "@evolu/react-web", "@evolu/web"],
  },
  plugins: [react()],
  server: {
    port: 51_999,
    strictPort: true,
  },
});
