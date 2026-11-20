---
name: verify-treediff-idempotence
description: Prove treeDiff twice-idempotence (re-ingesting a just-materialized snapshot emits zero Evolu row changes) with a bounded-exhaustive check that runs the real diff. Use after any change to packages/ingest diff logic, schema write builders/apply, node-id or mapping-id minting, or echo-suppression hashes, and when debugging duplicate/resurrected bookmark changes.
---

# Verify treeDiff idempotence

**The property (one sentence):** for every scenario in the checker's bound, running `treeDiff`, applying its row change-sets to in-memory rows the way the schema package's `applyWrites` does, and running `treeDiff` again with the same parsed tree, ledger, and `now` emits zero changes.

**The harm if it breaks (one sentence):** every re-ingest of an unchanged browser state would re-emit row writes, so bookmarks duplicate, trash and restores loop between the app and browsers, and every device syncs the churn.

## Run it

```bash
cd packages/ingest && bun run verify:treediff
```

Expected: `PASS: <N> scenarios in <t>s — run two emitted zero changes for every scenario in the bound`, plus two `known violation pinned:` lines (see below). Runs in under half a second; run it on every relevant change, not just before handoff. Exit code 1 on failure.

## What is covered

The checker (`packages/ingest/scripts/verify-treediff-idempotence.ts`) enumerates every scenario in a stated bound and calls the **real** `treeDiff` from `packages/ingest/src/diff/index.ts` twice per scenario:

- **A1 single-node** (~6k): one node slot fully crossed — parsed kind (bookmark/collection, kept in step with the seeded row kind), title, url, `parentUnspecified`, ledger variant (none/fresh/stale content-hash and remote-hash/other-source), `delta`, and mapping/canonical state (unmapped; orphan row without mapping; mapped with title/url/`deletedAt`/`lastPushedHash`/`removedAt` variants).
- **A1b missing-node trash**: mapped node absent from the parsed tree, exercising the trash pass and its ledger guard.
- **A2 bookmark+collection**: parent relations (root/child of mapped or unmapped collection), collection contexts (parsed-only, mapped-matching, mapped-and-missing, removed), parsed list order, ledger.
- **B sibling pair**: two bookmarks with matching/differing/trashed/hash-less canonical rows under root or a mapped collection, both parsed orders.
- **Micro suite** (29 scenarios, several pinning exact run-one counts): cycles, self-parent, dangling parents, row repair (mapping without row, node-id mismatch), un-remove flows, stale-echo suppression, three-way conflict cases, delta `parentUnspecified`, cross-source mappings and ledger entries, TTL boundary (age exactly `SUPPRESSION_TTL_MS`, and +1), collection trash, parent-move emits (and its suppressed stale-echo form), reorder emits nothing, separators emit nothing (alone, between bookmarks, and sparing a mapped row), url-less bookmarks are ignored.

Applying run-one changes uses an in-memory **applier** in the checker that mirrors the schema package's `applyWrites` (`packages/schema/src/apply.ts`) for exactly the builder kinds `treeDiff` emits: `bookmarkUpsert`/`collectionUpsert` (write provided columns), `bookmarkPatch`/`collectionPatch` (merge provided columns into an existing row; missing row = no-op), and `mappingUpsert`. It throws on any other change kind or table, and on a node id landing in both node tables.

## Coverage record (keep in step)

- **Verified code:** `packages/ingest/src/diff/index.ts` (`treeDiff` and its helpers: `emitMint`, `emitRowRepair`, `reconcileMappedNode`, `isStaleEcho`, `trashMissingNodes`, `orderedParsedNodes`, `isIngestable`).
- **Contracts the model mirrors:** `packages/schema/src/apply.ts` (upsert/update merge semantics), `packages/schema/src/writes.ts` (the builder kinds above, including `mappingUpsert`'s literal `key` column), `packages/schema/src/ids.ts` (`makeMappingKey`, deterministic `mintNodeId`/`mintMappingId`), `packages/extension-protocol` (`contentHashKey`, `remoteStateHashKey`, `SUPPRESSION_TTL_MS` = 10_000).
- **Sync commit:** `13169f1` (2026-11-20, Evolu change-set emit shape). If any of the files above changed after this commit, treat the verification as stale: re-read them against the checker, fix the checker or the bound as needed, run it, and only then move the sync commit forward (update this line to the new commit). Moving it without confirming means the skill lies about what is verified.
- **Change-shape tripwire:** if `treeDiff` starts emitting a builder kind outside bookmark/collection upsert+patch and `mappingUpsert`, the applier throws. Add the kind by copying its merge semantics from `apply.ts`, then extend the bound if the new kind carries a new decision.

## Reading a failure

1. **A `PASS` line followed by `known violation now satisfies the property`** — someone fixed a pinned finding (see below). Promote that scenario into the micro suite and drop the unique-external-id assumption from this skill.
2. **`applier threw: node id present in both tables`** — the scenario or the diff put one node id into both Evolu node tables (a kind flip between ingests). The bound deliberately excludes kind flips (real callers cannot produce them); fix the scenario, and if the diff itself can be driven into a flip by a real caller, that is a real bug.
3. **`run one emitted N changes, expected M`** — a micro-suite pin on an exact run-one count broke. Derive the expected count from `treeDiff` semantics by hand (mints pair mapping+row; patches pair with a `mappingUpsert` refresh) before deciding the pin or the diff is wrong.
4. **A failure whose scenario shape cannot occur from real callers** — check the caller contract before calling it a modeling error: delta batches are collapsed per external id in `apps/desktop/src/lib/diff-apply.ts` (`parsedFromOps`), and snapshot parsers read browser-native unique ids. If the checker produces input no caller can make, tighten the bound and record the assumption here; if a caller _can_ make it, it is a real bug.
5. **Any other run-two non-empty failure** — real violation until proven otherwise. The dump contains the full scenario JSON plus run-one and run-two changes. Replay it against `treeDiff` semantics by hand before changing anything: report the counterexample, do not weaken the property or the bound to make it pass, and do not change product code unless asked.

## Known violations (documented findings, not part of the bound)

`treeDiff` breaks twice-idempotence when the same `externalId` appears twice in `parsed` with different content: its bookkeeping maps (`mappingById`, `parsedByExternalId`, the in-run overlay) assume one entry per id, and the second entry races a stale in-run `lastPushedHash` read, so run two re-accepts stale content. The checker pins two counterexamples — plain, and compounded by a differing parent external id — as `known violation pinned:` lines; they assert run two is NON-empty, so a defensive fix in `treeDiff` (e.g. de-duplicating `parsed` by id at entry) flips them visibly. Callers cannot produce duplicate ids today (delta path collapses per id; parsers read unique browser-native ids), but nothing enforces uniqueness at the diff boundary.

## Scope limits (what a pass does NOT prove)

- Idempotence holds for **identical inputs including the same `now`**. Real callers pass a fresh `Date` each ingest; a run crossing the `SUPPRESSION_TTL_MS` boundary between runs can legitimately emit what the earlier run suppressed.
- The bound covers trees of at most two mapped slots plus one context slot, titles `A`/`B`/`Other`, urls from a three-value alphabet, one other source (`firefox`), and `delta` true/false. Larger trees are not enumerated.
- A parsed kind flipping between ingests (bookmark row becoming a collection row or vice versa) is **excluded**: under Evolu the two node tables would each hold a row with the same id, a caller-side merge hazard the diff cannot resolve. Real callers cannot produce flips.
- Application uses the in-memory applier, not a real Evolu store (a store per scenario is too slow). The applier is pinned to `apply.ts` merge semantics; drift there is the main false-pass risk. It also cannot see system columns (`createdAt`/`updatedAt`/`isDeleted`/`ownerId`), which the diff never writes.
- Not covered: concurrent runs against one store, cross-source interference beyond one other-source mapping/ledger entry, `originClientId`/provenance fields, and the extension gateway's echo-ledger bookkeeping around `treeDiff` (only its ledger-input effect is modeled).
