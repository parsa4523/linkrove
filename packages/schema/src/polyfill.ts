// Polyfills Evolu needs on runtimes that predate the upsert proposal
// (node 24.x, Electron main). Delegates to @evolu/common's own spec-conformant
// polyfill suite so Map/WeakMap upsert (including null/undefined stored values)
// and resource-management globals match what Evolu expects.

import { installPolyfills } from "@evolu/common/polyfills";

/**
 * Installs Map.prototype.getOrInsert, Map.prototype.getOrInsertComputed,
 * WeakMap.prototype.getOrInsert, WeakMap.prototype.getOrInsertComputed, and
 * DisposableStack polyfills if missing. Existing implementations are left
 * untouched, so the call is idempotent.
 */
export const installEvoluNodePolyfills = (): void => {
  installPolyfills();
};
