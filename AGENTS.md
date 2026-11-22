# Bookmark — Agent Guide

This file guides Claude Code (claude.ai/code) and other coding agents working in this repository. `CLAUDE.md` is a symlink to this file.

Bookmark is a cross-browser bookmark sync app: an Electron desktop shell, a WXT browser extension (sensor + actuator), and a relay sync server — built on Effect 4 and Evolu 2 local-first sync. Monorepo managed with Bun workspaces + Turborepo.

## Commands

```bash
bun install                # postinstall runs husky + scripts/fix-sqlite-abi.sh (better-sqlite3 ABI fix for Electron)
bun run dev                # all apps via turbo (persistent)
bun run build              # turbo run build
bun run check-types        # turbo run check-types (tsc --noEmit per package)
bun run test               # turbo run test (vitest per package)
bun run check              # ultracite check (lint)
bun run fix                # ultracite fix (format + autofix)
```

- **Single test file**: `cd` into the package and run `bunx vitest run path/to/file.test.ts` (Effect tests use `@effect/vitest` with `it.effect`).
- **Desktop smoke test**: `cd apps/desktop && bun run smoke` (script: `apps/desktop/scripts/smoke.ts`).
- **Boot forensics**: `apps/desktop/scripts/boot-forensics.ts` — runbook for diagnosing Electron boot hangs (expect `pkill -9` of Electron, sandbox off).
- **Extension dev**: `cd apps/extension && bun run dev` — WXT opens a throwaway Chrome on port 5555; its profile persists at `.wxt/chrome-data` (stale state lives there).
- **CDP debugging**: `REMOTE_DEBUGGING_PORT` passes through turbo `dev` to the Electron main process (see `turbo.json` `passThroughEnv`).
- **Pre-commit**: husky + lint-staged run `bunx ultracite fix` on staged files.

## Environment (Varlock)

- Each app owns its env schema in `.env.schema`; Varlock generates `src/env.ts`. Run `bun run env:generate` in the app after changing a schema.
- Bun's automatic env loading is disabled in `bunfig.toml`; the app bootstrap loads Varlock. Run standalone tools from the owning app directory so they pick up that app's schema.

## Architecture

Data flows through two ingestion paths into the renderer's Evolu owner db, then out via an actuator path and Evolu's own sync:

```
Browser bookmark files ──(ingest-watch, parsers, treeDiff)──┐
                                                            ├──> Evolu owner db (renderer, OPFS, encrypted)
Extension sensor ──WS :49871──> ExtensionGateway ──IPC──────┤        │
                                                            │        ▼ (actuator: diff db vs browser)
Extension actuator <──────WS :49871 (ActuatorBatch/OpAck)───┘   ActuatorBatch -> extension applies ops

Evolu owner db <──Evolu RBSR over WS──> embedded relay (Electron MAIN; ciphertext blobs only;
bound on all interfaces at :49872, tailnet-exposed; owner-gated via `bookmark:registerEvoluOwnerId`)
```

- **`apps/desktop`** — Electron app. Main process: ExtensionGateway (pairing, sensor fan-out to renderer, actuator fan-out back, replay buffer), ingest file-watchers, embedded Evolu relay, capture cache. Renderer: React UI (`src/features/` — bookmarks, tags, command palette, settings, theme) over the Evolu owner db (`src/evolu/`). IPC contract: preload exposes `window.bookmark` (`bookmark:sourceSnapshot`, `bookmark:sensorBatch`, `bookmark:opAck`, `bookmark:extensionStatus` down; `sendSensorBatchAck`, `sendActuatorBatch`, `requestReingest`, `getConfig`, `registerEvoluOwnerId`, `rotatePairingToken` up).
- **`apps/extension`** — WXT extension. Sensor watches browser bookmarks → `SensorBatch` frames; actuator applies `ActuatorBatch` ops from the app. Renderer-side echo suppression (store lives in the app).
- **`packages/schema`** — Evolu schema: tables, named queries, write builders, the `applyWrites` adapter, UI row shapes (`bridge.ts`), deterministic ids (`ids.ts`), Evolu node polyfills (`polyfill.ts`).
- **`packages/extension-protocol`** — wire protocol v1 (Effect Schema tagged structs, JSON frames): SensorOp/ActuatorOp unions, `parseFrame`/`encodeFrame`, `contentHashKey`, ports 49871 (extension) / 49872 (relay), `SUPPRESSION_TTL_MS`.
- **`packages/ingest`** — browser parsers (Chromium/Firefox/Safari), browser-source registry, and `treeDiff` (parsed vs canonical vs mappings vs ledger → Evolu change-sets applied with `applyWrites`; must be idempotent — second run emits zero changes).
- **`packages/server-core`** — shared Effect layers/services: extension gateway, embedded Evolu relay (`evolu-relay.ts`), ingest-watch, config, sql (capture cache), logger.

### Key invariants

- **Mapping-id namespaces must converge**: sensor-path diff uses `${browserClientId}:extension:` prefixes while snapshot path mints `${browser}:${profile}:` — the gateway links `browserClientId` → `(browser, profileAlias)` so one node isn't ingested twice (echo-ledger suppression via `contentHashKey` + TTL is the only other guard).
- **treeDiff is twice-idempotent over change-sets**: running it again on the just-materialized state emits zero changes. Prove changes with `cd packages/ingest && bun run verify:treediff` (bounded-exhaustive, ~11.6k scenarios).
- **Every Evolu query row is nullable** (remote patches materialize sparse rows) and carries the system columns `ownerId`/`isDeleted`. Narrow at one boundary: `apps/desktop/src/lib/library.ts`.
- **The relay is reconstructible, not regenerable**: deleting `<userData>/evolu-relay.db` is safe (clients repopulate it from local dbs); its queued mail is not, so restart tolerance for Evolu's bare `CREATE TABLE` DDL lives in `evolu-relay.ts` (`tolerateDriver`), never a db wipe.
- **`docs/implementation-notes.md` pins cross-package contracts** (protocol schemas, diff behavior, IPC channels, relay contract). Read it before changing any protocol/schema/sync surface, and update it when contracts change.
- **Dependency discipline**: `effect` must resolve to a single `^4.0.0` copy repo-wide (`bun pm ls effect`); the Evolu family (`@evolu/common`, `@evolu/react`, `@evolu/web`, `@evolu/nodejs`) moves together — check upstream peer ranges before bumping one.
- **`postinstall` runs `scripts/fix-sqlite-abi.sh`** — keep it working when bumping Electron or better-sqlite3.

## Learning more about Effect

This repository uses the Effect TypeScript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md` **completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the guide doesn't cover, search through the source code in `node_modules/effect/src`.

Effect 4 idioms used throughout: `Effect.gen`, `Effect.fn('name')`, `Context.Service` for services, `Schema.TaggedError` for errors, `Layer.effect`/`Layer.succeed`, `Effect.catchTag`/`catchTags`.

## Evolu

This repository syncs with Evolu 2 (local-first, end-to-end encrypted). The shipped copy inside the installed package is authoritative: read `node_modules/@evolu/common/src/` (JSDoc is the API reference) and the local-first layer in `node_modules/@evolu/common/src/local-first/`. The relay contract lives in `packages/server-core/src/evolu-relay.ts`; the renderer bootstrap in `apps/desktop/src/evolu/store.ts`. `scripts/evolu-spike/REPORT.md` is the worked proof (relay + two-client sync + wipe recovery, search benchmarks, Electron gotchas). Measured facts that bit us once are pinned in `docs/implementation-notes.md` ("Evolu facts").

## Lint/quality rules enforced by Ultracite

- **Object keys MUST be alphabetically sorted** (sort-keys); **no barrel-file index re-exports** (use package.json exports maps to concrete files); interface over type for object types; no non-null assertions; no explicit `any` (use `unknown` + narrow); arrow functions; no bitwise except hash code (needs oxlint-disable comment); regex needs `u` flag + named groups; `Effect.log` in Effect code, `console.log` only in Electron main where unavoidable; tests import from `vitest` or `@effect/vitest`.

This project uses **Ultracite**, a zero-config preset that enforces strict code quality standards through automated formatting and linting.

## Quick Reference

- **Format code**: `bunx ultracite fix`
- **Check for issues**: `bunx ultracite check`
- **Diagnose setup**: `bunx ultracite doctor`

Oxlint + Oxfmt (the underlying engine) provides robust linting and formatting. Most issues are automatically fixable.

---

## Core Principles

Write code that is **accessible, performant, type-safe, and maintainable**. Focus on clarity and explicit intent over brevity.

### Type Safety & Explicitness

- Use explicit types for function parameters and return values when they enhance clarity
- Prefer `unknown` over `any` when the type is genuinely unknown
- Use const assertions (`as const`) for immutable values and literal types
- Leverage TypeScript's type narrowing instead of type assertions
- Use meaningful variable names instead of magic numbers - extract constants with descriptive names

### Modern JavaScript/TypeScript

- Use arrow functions for callbacks and short functions
- Prefer `for...of` loops over `.forEach()` and indexed `for` loops
- Use optional chaining (`?.`) and nullish coalescing (`??`) for safer property access
- Prefer template literals over string concatenation
- Use destructuring for object and array assignments
- Use `const` by default, `let` only when reassignment is needed, never `var`

### Async & Promises

- Always `await` promises in async functions - don't forget to use the return value
- Use `async/await` syntax instead of promise chains for better readability
- Handle errors appropriately in async code with try-catch blocks
- Don't use async functions as Promise executors

### React & JSX

- Use function components over class components
- Call hooks at the top level only, never conditionally
- Specify all dependencies in hook dependency arrays correctly
- Use the `key` prop for elements in iterables (prefer unique IDs over array indices)
- Nest children between opening and closing tags instead of passing as props
- Don't define components inside other components
- Use semantic HTML and ARIA attributes for accessibility:
  - Provide meaningful alt text for images
  - Use proper heading hierarchy
  - Add labels for form inputs
  - Include keyboard event handlers alongside mouse events
  - Use semantic elements (`<button>`, `<nav>`, etc.) instead of divs with roles

### Error Handling & Debugging

- Remove `console.log`, `debugger`, and `alert` statements from production code
- Throw `Error` objects with descriptive messages, not strings or other values
- Use `try-catch` blocks meaningfully - don't catch errors just to rethrow them
- Prefer early returns over nested conditionals for error cases

### Code Organization

- Keep functions focused and under reasonable cognitive complexity limits
- Extract complex conditions into well-named boolean variables
- Use early returns to reduce nesting
- Prefer simple conditionals over nested ternary operators
- Group related code together and separate concerns

### Security

- Add `rel="noopener"` when using `target="_blank"` on links
- Avoid `dangerouslySetInnerHTML` unless absolutely necessary
- Don't use `eval()` or assign directly to `document.cookie`
- Validate and sanitize user input

### Performance

- Avoid spread syntax in accumulators within loops
- Use top-level regex literals instead of creating them in loops
- Prefer specific imports over namespace imports
- Avoid barrel files (index files that re-export everything)
- Use proper image components (e.g., Next.js `<Image>`) over `<img>` tags

### Framework-Specific Guidance

**Next.js:**

- Use Next.js `<Image>` component for images
- Use `next/head` or App Router metadata API for head elements
- Use Server Components for async data fetching instead of async Client Components

**React 19+:**

- Use ref as a prop instead of `React.forwardRef`

**Solid/Svelte/Vue/Qwik:**

- Use `class` and `for` attributes (not `className` or `htmlFor`)

---

## Testing

- Write assertions inside `it()` or `test()` blocks
- Avoid done callbacks in async tests - use async/await instead
- Don't use `.only` or `.skip` in committed code
- Keep test suites reasonably flat - avoid excessive `describe` nesting

## When Oxlint + Oxfmt Can't Help

Oxlint + Oxfmt will catch most mechanical issues automatically. Focus your attention on:

1. **Business logic correctness** - Oxlint + Oxfmt can't validate your algorithms
2. **Meaningful naming** - Use descriptive names for functions, variables, and types
3. **Architecture decisions** - Component structure, data flow, and API design
4. **Edge cases** - Handle boundary conditions and error states
5. **User experience** - Accessibility, performance, and usability considerations
6. **Documentation** - Add comments for complex logic, but prefer self-documenting code

---

Most formatting and common issues are automatically fixed by Oxlint + Oxfmt. Run `bunx ultracite fix` before committing to ensure compliance.

## Agent skills

### Issue tracker

Issues live as local markdown under `.scratch/<feature>/` — no remote tracker. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`.

## CodeGraph

In repositories indexed by CodeGraph (a `.codegraph/` directory exists at the repo root), reach for it BEFORE grep/find or reading files when you need to understand or locate code:

- **MCP tool** (when available): `codegraph_explore` answers most code questions in one call — the relevant symbols' verbatim source plus the call paths between them, including dynamic-dispatch hops grep can't follow. Name a file or symbol in the query to read its current line-numbered source. If it's listed but deferred, load it by name via tool search.
- **Shell** (always works): `codegraph explore "<symbol names or question>"` prints the same output.

If there is no `.codegraph/` directory, skip CodeGraph entirely — indexing is the user's decision.
