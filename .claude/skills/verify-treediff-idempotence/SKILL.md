---
name: verify-treediff-idempotence
description: Prove treeDiff twice-idempotence (re-ingesting a just-materialized snapshot emits zero LiveStore events) with a bounded-exhaustive check that runs the real diff. Use after any change to packages/ingest diff logic, schema events/materializers, node-id minting, mapping ids, or echo-suppression hashes, and when debugging duplicate/resurrected bookmark commits.
---

# Verify treeDiff idempotence

**The property (one sentence):** for every scenario in the checker's bound, running `treeDiff`, materializing its commits into the canonical rows and mappings, and running `treeDiff` again with the same parsed tree, ledger, and `now` emits zero commits.

**The harm if it breaks (one sentence):** every re-ingest of an unchanged browser state would re-emit node/mapping events, so bookmarks duplicate, trash and restores loop between the app and browsers, and the sync eventlog fills with churn.

## Run it

```bash
cd packages/ingest && bun run verify:treediff
```

Expected: `PASS: <N> scenarios in <t>s — run two emitted zero commits for every scenario in the bound`, plus two `known violation pinned:` lines (see below). Runs in under a second; run it on every relevant change, not just before handoff. Exit code 1 on failure.

## What is covered

The checker (`packages/ingest/scripts/verify-treediff-idempotence.ts`) enumerates every scenario in a stated bound and calls the **real** `treeDiff` from `packages/ingest/src/diff/index.ts` twice per scenario:

- **A1 single-node** (~37k): one node slot fully crossed — kind (bookmark/collection/separator), title, url, `parentUnspecified`, ledger variant (none/fresh/stale content-hash and remote-hash/other-source), `delta`, and mapping/canonical state (unmapped; orphan row without mapping; mapped with kind/title/url/order-key/`deletedAt`/`lastPushedHash`/`removedAt` variants).
- **A1b missing-node trash**: mapped node absent from the parsed tree, exercising the trash pass and its ledger guard.
- **A2 bookmark+collection**: parent relations (root/child of mapped or unmapped collection), collection contexts (parsed-only, mapped-matching, mapped-and-missing, removed), parsed list order, ledger, order-key variants.
- **B sibling pair**: two bookmarks with matching/swapped/differing/trashed canonical rows under root or a mapped collection, both parsed orders.
- **Micro suite** (23 scenarios): cycles, self-parent, dangling parents, row repair (mapping without row, node-id mismatch), un-remove flows, stale-echo suppression, three-way conflict cases, delta `parentUnspecified`, cross-source mappings and ledger entries, TTL boundary (age exactly `SUPPRESSION_TTL_MS`, and +1), order-key spill past a high canonical key.

Materialization of run-one commits uses an in-memory **mirror materializer** in the checker that mirrors `packages/schema/src/livestore/materializers.ts` for the four events `treeDiff` emits: `v1.mappingUpserted`, `v1.nodeUpserted`, `v1.nodeMoved`, `v1.nodeTrashed` (including `nodeMoved` un-trashing and `nodeUpserted` reset of `deletedAt`). It throws on any other event name.

## Coverage record (keep in step)

- **Verified code:** `packages/ingest/src/diff/index.ts` (`treeDiff` and its helpers: `emitMint`, `emitRowRepair`, `reconcileMappedNode`, `isStaleEcho`, `trashMissingNodes`, `orderedParsedNodes`).
- **Contracts the model mirrors:** `packages/schema/src/livestore/materializers.ts` (the four events above), `packages/schema/src/ids.ts` (`makeMappingId`, deterministic `mintNodeId`), `packages/extension-protocol` (`contentHashKey`, `remoteStateHashKey`, `SUPPRESSION_TTL_MS` = 10_000).
- **Sync commit:** `6b87797` (2026-11-16). If any of the files above changed after this commit, treat the verification as stale: re-read them against the checker, fix the checker or the bound as needed, run it, and only then move the sync commit forward (update this line to the new commit). Moving it without confirming means the skill lies about what is verified.
- **Event-name tripwire:** if `treeDiff` starts emitting a fifth event name, the checker throws. Add the event to the mirror by copying its semantics from `materializers.ts`, then extend the bound if the new event carries a new decision.

## Reading a failure

1. **A `PASS` line followed by `known violation now satisfies the property`** — someone fixed a pinned finding (see below). Promote that scenario into the micro suite and drop the unique-external-id assumption from this skill.
2. **`treeDiff threw on run ...` with `invalid order key`** — almost always a modeling error in the checker: order keys must be valid fractional-indexing keys (`a` + digits, e.g. `a0`, `a5`; `zz`/`b0` are invalid). Fix the scenario alphabet.
3. **A failure whose scenario shape cannot occur from real callers** — check the caller contract before calling it a modeling error: delta batches are collapsed per external id in `apps/desktop/src/lib/diff-apply.ts` (`parsedFromOps`), and snapshot parsers read browser-native unique ids. If the checker produces input no caller can make, tighten the bound and record the assumption here; if a caller _can_ make it, it is a real bug.
4. **Any other run-two non-empty failure** — real violation until proven otherwise. The dump contains the full scenario JSON plus run-one and run-two commits. Replay it against `treeDiff` semantics by hand before changing anything: report the counterexample, do not weaken the property or the bound to make it pass, and do not change product code unless asked.

## Known violations (documented findings, not part of the bound)

`treeDiff` breaks twice-idempotence when the same `externalId` appears twice in `parsed` (with different content, or identical content at different indexes): its bookkeeping maps (`mappingById`, `parsedByExternalId`) assume one entry per id, and the second entry races a stale in-run `lastPushedHash` read, so run two re-accepts stale content and emits commits. The checker pins both counterexamples as `known violation pinned:` lines — they assert run two is NON-empty, so a defensive fix in `treeDiff` (e.g. de-duplicating `parsed` by id at entry) flips them visibly. Callers cannot produce duplicate ids today (delta path collapses per id; parsers read unique browser-native ids), but nothing enforces uniqueness at the diff boundary.

## Scope limits (what a pass does NOT prove)

- Idempotence holds for **identical inputs including the same `now`**. Real callers pass a fresh `Date` each ingest; a run crossing the `SUPPRESSION_TTL_MS` boundary between runs can legitimately emit what the earlier run suppressed.
- The bound covers trees of at most two mapped slots plus one context slot, titles `A`/`B`/`Other`, urls from a three-value alphabet, order keys `a0`/`a1`/`a5`, one other source (`firefox`), and `delta` true/false. Larger trees are not enumerated.
- Materialization uses the mirror materializer, not a real LiveStore store (a store per scenario is too slow, and LiveStore does not expose standalone materializer execution). The mirror is 40 lines pinned to `materializers.ts`; drift there is the main false-pass risk.
- Not covered: concurrent runs against one store, cross-source interference beyond one other-source mapping/ledger entry, `originClientId`/provenance fields, and the extension gateway's echo-ledger bookkeeping around `treeDiff` (only its ledger-input effect is modeled).
