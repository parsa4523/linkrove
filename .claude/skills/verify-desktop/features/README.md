# Bookmark desktop verification map

This directory is the maintained source for verifying the user-facing behavior of the Bookmark desktop app (`apps/desktop`). Read the index before driving the app, then use the matching feature file as the recipe. Harness details live in the parent [SKILL.md](../SKILL.md).

## Baseline preconditions

- Boot a fresh verification instance: `cd apps/desktop && bun run smoke --keep`, and require `6/6 checks passed.` before driving anything else.
- `bun scripts/drive.ts --doctor` passes (CDP :9222 reachable, page target `Bookmark`, library UI rendered).
- If CDP :9222 was already serving a `Bookmark` window before your run, smoke attaches instead of booting — say so in the proof; do not kill an instance you did not start without asking.
- Writes persist in the dev store (OPFS in `~/Library/Application Support/@bookmark/desktop`). Drive with unique timestamped names (`Verify <ISO timestamp>`) so runs never collide with each other or real data.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Drive the real user path: click buttons / dispatch the app's key events; never `store.commit(...)` from the console.
- Prefer aria labels, text labels, and the sheet classes over coordinates or DOM position. The full handle table is in [SKILL.md](../SKILL.md#drive).
- React inputs: set value with the native setter + `input` event, then await a tick before asserting.
- React state updates need an awaited tick before asserting classes or text.
- Dev renderer (localhost:5173) and prod renderer (file://) keep separate OPFS stores — proofs name which one they used.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof = screenshot + `document.body.innerText` dump + the exact expressions sent, in `proof.md`.
- Mutation proof = the change visible in a second, read-only view (grid text, sidebar counts, another view switch).
- Record the feature ID and entry point used with every artifact.
- Report an unreachable path with the attempted step and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with CDP` starts with `Preconditions:` and uses labeled bullets pairing each user action with the exact expression/command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Add a bookmark](./add-bookmark.md) — sheet open/validate/commit/cancel, auto-title fetch, all four entry points.
- [Organize bookmarks](./organize-bookmarks.md) — edit sheet, favorite, trash/restore via Archive, tags, sort and view modes.
- [Collections](./collections.md) — create, rename, select, nested create, counts.
- [Command palette](./command-palette.md) — open, search, open URL, run commands.
- [Extension sync](./extension-sync.md) — pairing, browser→app sensor, app→browser push.
- [Native window appearance](./native-window.md) — macOS vibrancy verification + live bug runbook (currently broken; fix pending verification).

## Backlog (not yet mapped)

- Settings panels in depth (Sources/Sync/Appearance beyond the entry points used above), file-source ingest, relay multi-device sync, grid DnD reorder edge cases.
