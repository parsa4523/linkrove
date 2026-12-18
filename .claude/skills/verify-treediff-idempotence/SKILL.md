---
name: verify-treediff-idempotence
description: Prove the add-only treeDiff is twice-idempotent and never mints two bookmark rows for one URL, with a bounded-exhaustive check that runs the real diff. Use after any change to packages/ingest diff logic, schema write builders/apply, or node-id or mapping-id minting, and when debugging duplicate or resurrected bookmarks.
---

# Verify treeDiff idempotence

**The properties (one sentence each):** for every scenario in the checker's bound, running `treeDiff`, applying its change-sets to in-memory rows the way `applyWrites` does, and running `treeDiff` again with the same parsed tree, ledger and `now` emits zero changes; and after the run no two bookmark rows share a URL key.

**The harm if it breaks:** every re-ingest of an unchanged browser state re-emits row writes, or one page accumulates several bookmarks, and every device syncs the churn.

## Run it

```bash
cd packages/ingest && bun run verify:treediff
```

Expected: `PASS: 399 scenarios — run two emitted zero changes for every scenario in the bound`. Runs in well under a second; run it on every relevant change, not just before handoff. Exit code 1 on the first violation.

## Why two properties

Idempotence does **not** imply one-URL-one-bookmark. An add-only diff that mints a duplicate is still idempotent, because its ledger remembers what it just added, so a second run adds nothing. The two are asserted separately; dropping the second hides exactly the bug this checker exists to catch.

## What is covered

The checker (`packages/ingest/scripts/verify-treediff-idempotence.ts`) enumerates every scenario in a stated bound and calls the **real** `treeDiff` twice per scenario against an in-memory store:

- **URL pairs**: fourteen spellings of one page (`http`/`https`, `www.`, one and several trailing slashes, upper-case host, `#fragment`, `utm_*`, reordered parameters, default port), plus two that are genuinely different pages (`/other`, a non-default port). Every ordered pair is ingested, so 196 scenarios ask which spellings collide.
- **Existing row meets a new id**: a stored bookmark in one spelling meets the same page in every other spelling arriving under a new id, for all 196 pairs. The ledger cannot match a new id, so only the URL key stands in the way. Half the stored rows are Archived, which must still block a re-add.
- **Tree shapes** (7): empty, flat in both orders, nesting two levels deep, a collection listed after its bookmarks, an unused collection that must not materialize, separators and url-less bookmarks that must emit nothing.

Applying changes uses an in-memory **applier** that mirrors the schema package's `applyWrites` (`packages/schema/src/apply.ts`) for exactly the kinds `treeDiff` emits: `bookmarkUpsert`, `collectionUpsert` and `mappingUpsert`, each writing its provided columns onto the row. It throws on any other change kind or table.

## Scope limits (what a pass does NOT prove)

- **A pass cannot detect a change to the normalisation rules.** Any self-consistent key satisfies both properties, so switching `normalizeUrl` to different rules leaves this checker green. The rules themselves are pinned by `packages/schema/src/url.test.ts` and by the dedupe case in `packages/ingest/src/diff/index.test.ts` — run those for a rules change.
- Idempotence holds for **identical inputs including the same `now`**. Real callers pass a fresh `Date` each ingest.
- The bound covers trees of at most four nodes and one stored row. Larger trees are not enumerated.
- Application uses the in-memory applier, not a real Evolu store. One scenario also runs against a real database in `packages/ingest/src/diff/real-apply.test.ts`. The applier is pinned to `apply.ts` merge semantics; drift there is the main false-pass risk. It cannot see system columns (`createdAt`/`updatedAt`/`isDeleted`/`ownerId`), which the diff never writes.
- Not covered: concurrent runs against one store, or the extension gateway's batching around `treeDiff`.

## Reading a failure

1. **`two bookmark rows share the URL key "…"`** — the diff added a second row for a URL already in the library. Check the `knownUrls` set in `treeDiff` and that `normalizeUrl` is applied to both sides.
2. **`run two emitted N changes`** — a second pass is not a no-op. Replay the dumped scenario against `treeDiff` semantics by hand before changing anything; do not weaken the property or the bound to make it pass.
3. **`applier threw: unexpected change shape …`** — `treeDiff` started emitting a builder kind outside the three upserts. Add the kind by copying its merge semantics from `apply.ts`, then extend the bound if it carries a new decision.

## Trusting the checker

A checker that cannot fail proves nothing. To confirm it still can, disable the URL dedupe in `treeDiff` (make the `knownUrls.has(...)` test `false`) and re-run: expect 176 `FAIL` lines. Restore the diff and expect `PASS`.
