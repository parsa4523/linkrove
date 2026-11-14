# Bookmark — Agent Guide

This file guides Claude Code (claude.ai/code) and other coding agents working in this repository. `CLAUDE.md` is a symlink to this file.

Bookmark is a cross-browser bookmark sync app: an Electron desktop shell, a WXT browser extension (sensor + actuator), and a relay sync server — built on Effect 4 and LiveStore 0.5. Monorepo managed with Bun workspaces + Turborepo.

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
- **Relay** runs Electron as plain Node (`ELECTRON_RUN_AS_NODE=1 electron src/main.ts`) so `better-sqlite3` uses the Electron ABI.
- **Pre-commit**: husky + lint-staged run `bunx ultracite fix` on staged files.

## Environment (Varlock)

- Each app owns its env schema in `.env.schema`; Varlock generates `src/env.ts`. Run `bun run env:generate` in the app after changing a schema.
- Bun's automatic env loading is disabled in `bunfig.toml`; the app bootstrap loads Varlock. Run standalone tools from the owning app directory so they pick up that app's schema.

## Architecture

Data flows through two ingestion paths into one LiveStore store, then back out via an actuator path:

```
Browser bookmark files ──(ingest-watch, parsers, treeDiff)──┐
                                                            ├──> LiveStore store (renderer, OPFS)
Extension sensor ──WS :49871──> ExtensionGateway ──IPC──────┤        │
                                                            │        ▼ (actuator: diff store vs browser)
Extension actuator <──────WS :49871 (ActuatorBatch/OpAck)───┘   ActuatorBatch -> extension applies ops

LiveStore store <──sync──> Relay :49872 (eventlog SQLite, pairing token, tailscale-exposed)
```

- **`apps/desktop`** — Electron app. Main process: ExtensionGateway (pairing, sensor fan-out to renderer, actuator fan-out back, replay buffer), ingest file-watchers. Renderer: React UI (`src/features/` — bookmarks, tags, command palette, settings, theme) hosting the LiveStore store via a web worker. IPC contract: preload exposes `window.bookmark` (`bookmark:sourceSnapshot`, `bookmark:sensorBatch`, `bookmark:opAck`, `bookmark:extensionStatus` down; `sendSensorBatchAck`, `sendActuatorBatch`, `requestReingest`, `getConfig`, `rotatePairingToken` up).
- **`apps/extension`** — WXT extension. Sensor watches browser bookmarks → `SensorBatch` frames; actuator applies `ActuatorBatch` ops from the app. Renderer-side echo suppression (store lives in the app).
- **`apps/relay`** — LiveStore sync backend. Persists `LiveStoreEvent.Global.Encoded` rows in `eventlog_v1{storeId}` SQLite; ascending-seqNum validation, single-transaction push (Semaphore(1) per store), LIMIT 500 pull pages, notify broadcast; pairing-token auth at WS connect.
- **`packages/schema`** — LiveStore schema: events, tables, materializers, queries, node-id minting (`ids.ts`), tree bridge.
- **`packages/extension-protocol`** — wire protocol v1 (Effect Schema tagged structs, JSON frames): SensorOp/ActuatorOp unions, `parseFrame`/`encodeFrame`, `contentHashKey`, ports 49871 (extension) / 49872 (relay), `SUPPRESSION_TTL_MS`.
- **`packages/ingest`** — browser parsers (Chromium/Firefox/Safari), browser-source registry, and `treeDiff` (parsed vs canonical vs mappings vs ledger → LiveStore commits; must be idempotent — second run emits zero events).
- **`packages/sync`** — custom LiveStore SyncBackend: protocol frames, worker-safe client, server.
- **`packages/server-core`** — shared Effect layers/services: extension gateway, host sync server, ingest-watch, config, sql, logger.

### Key invariants

- **Mapping-id namespaces must converge**: sensor-path diff uses `${browserClientId}:extension:` prefixes while snapshot path mints `${browser}:${profile}:` — the gateway links `browserClientId` → `(browser, profileAlias)` so one node isn't ingested twice (echo-ledger suppression via `contentHashKey` + TTL is the only other guard).
- **`docs/implementation-notes.md` pins cross-package contracts** (protocol schemas, diff behavior, IPC channels, sync backend interface). Read it before changing any protocol/schema/sync surface, and update it when contracts change.
- **Dependency discipline**: `effect` must resolve to a single `^4.0.0` copy repo-wide (`bun pm ls effect`); `@livestore/*` pinned at `0.5.0`; never mix 0.4-era LiveStore packages. `@livestore/peer-deps` is intentionally skipped (duplicate-effect hazard); peers installed manually at root.
- **`postinstall` runs `scripts/fix-sqlite-abi.sh`** — keep it working when bumping Electron or better-sqlite3.

## Learning more about Effect

This repository uses the Effect TypeScript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md` **completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the guide doesn't cover, search through the source code in `node_modules/effect/src`.

Effect 4 idioms used throughout: `Effect.gen`, `Effect.fn('name')`, `Context.Service` for services, `Schema.TaggedError` for errors, `Layer.effect`/`Layer.succeed`, `Effect.catchTag`/`catchTags`.

## LiveStore

This repository uses LiveStore 0.5.x (Effect 4 cohort). Vendored docs live in `docs/third-party/livestore/`; the shipped copy inside the installed package is authoritative (`node_modules/@livestore/livestore/docs`). Canonical examples: `node_modules/@livestore/common/src/__tests__/fixture.ts`. Devtools plugin is sponsor-gated — the app must work without it.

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

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.

### Design source of truth

UI design lives in the Doop design canvas — design there first, then implement. See `docs/agents/design.md`.
