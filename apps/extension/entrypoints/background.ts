import { ExtensionEngine } from "../src/lib/engine.ts";

/**
 * Linkrove extension service worker (MV3 for chrome, persistent background
 * page for the firefox MV2 build).
 *
 * All engine wiring lives in src/lib/engine.ts; everything side-effectful is
 * registered synchronously inside main() so MV3 event wakeup keeps working
 * (wxt evaluates this module at build time, so module-level side effects are
 * not allowed here).
 */
export default defineBackground({
  main() {
    const engine = new ExtensionEngine();
    engine.start();
  },
  persistent: true,
});
