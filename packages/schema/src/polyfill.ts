// Polyfills Evolu needs on runtimes that predate the upsert proposal
// (node 24.x, Electron main). Install before any Evolu code runs.

interface Upsertable<K, V> {
  get: (key: K) => V | undefined;
  has: (key: K) => boolean;
  set: (key: K, value: V) => this;
}

const getOrInsert = function getOrInsert<K, V>(
  this: Upsertable<K, V>,
  key: K,
  value: V
): V {
  if (!this.has(key)) {
    this.set(key, value);
  }
  return this.get(key) ?? value;
};

// The upsert proposal's computed form takes a callback parameter by spec; the
// no-callback lint rule does not apply to it.
/* oxlint-disable promise/prefer-await-to-callbacks, node/callback-return -- proposal-mandated callback parameter */
const getOrInsertComputed = function getOrInsertComputed<K, V>(
  this: Upsertable<K, V>,
  key: K,
  callback: (key: K) => V
): V {
  if (!this.has(key)) {
    const value = callback(key);
    this.set(key, value);
    return value;
  }
  return this.get(key) ?? callback(key);
};
/* oxlint-enable promise/prefer-await-to-callbacks, node/callback-return */

const defineIfMissing = (
  target: object,
  name: string,
  value: (...args: never[]) => unknown
): void => {
  const existing = Object.getOwnPropertyDescriptor(target, name)?.value;
  if (typeof existing === "function") {
    return;
  }
  Object.defineProperty(target, name, {
    configurable: true,
    enumerable: false,
    value,
    writable: true,
  });
};

/**
 * Installs Map.prototype.getOrInsert, Map.prototype.getOrInsertComputed,
 * WeakMap.prototype.getOrInsert, and WeakMap.prototype.getOrInsertComputed
 * per the ES upsert proposal. Existing implementations are left untouched, so
 * the call is idempotent and safe before Evolu's own polyfills.
 */
export const installEvoluNodePolyfills = (): void => {
  defineIfMissing(Map.prototype, "getOrInsert", getOrInsert as never);
  defineIfMissing(
    Map.prototype,
    "getOrInsertComputed",
    getOrInsertComputed as never
  );
  defineIfMissing(WeakMap.prototype, "getOrInsert", getOrInsert as never);
  defineIfMissing(
    WeakMap.prototype,
    "getOrInsertComputed",
    getOrInsertComputed as never
  );
};
