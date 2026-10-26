// Id helpers: mapping ids, deterministic node ids minted from mapping ids.
import { nanoid } from "@livestore/livestore";

/** `${browser}:${profile}:${externalId}` — stable per browser-profile node. */
export const makeMappingId = (
  browser: string,
  profile: string,
  externalId: string
): string => `${browser}:${profile}:${externalId}`;

/** `${browser}:${profile}` — stable per browser-profile source. */
export const makeSourceId = (browser: string, profile: string): string =>
  `${browser}:${profile}`;

// 64-bit FNV-1a over UTF-8 bytes, two independent rounds for a 128-bit digest.
const fnv1a64 = (seed: bigint, input: string): bigint => {
  let hash = seed;
  for (const byte of new TextEncoder().encode(input)) {
    // oxlint-disable-next-line no-bitwise -- hash construction needs bitwise ops
    hash ^= BigInt(byte);
    hash *= 0x1_00_00_00_01_b3n;
    // oxlint-disable-next-line no-bitwise -- hash construction needs bitwise ops
    hash &= 0xff_ff_ff_ff_ff_ff_ff_ffn;
  }
  return hash;
};

/**
 * Deterministic node id minted from a mapping id: stable across diff runs
 * and machines without coordination (same input -> same id).
 */
export const mintNodeId = (mappingId: string): string => {
  const a = fnv1a64(0xcb_f2_9c_e4_84_22_23_25n, mappingId);
  const b = fnv1a64(0x27_d4_eb_2f_16_56_67_c5n, `salt:${mappingId}`);
  return `n_${a.toString(36)}${b.toString(36)}`;
};

export const newId = (prefix?: string): string => {
  const id = nanoid();
  return prefix === undefined ? id : `${prefix}_${id}`;
};
