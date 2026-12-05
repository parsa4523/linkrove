---
name: verify-desktop
description: "Drive the Bookmark desktop Electron app (apps/desktop) over CDP :9222 to prove user-facing behavior: launch via the smoke script, doctor check, exercise add/edit/collections/tags/palette/sync flows through the real UI with stable aria handles, capture evidence under apps/desktop/artifacts. Use before claiming any desktop UI change works."
---

# Verify the Bookmark desktop app

Every claim that a desktop change works must come from driving the real app: launch it, exercise the feature the way a user would, capture evidence. This skill is the scripted way. It drives the Electron renderer over the Chrome DevTools Protocol (CDP), the same path as `apps/desktop/scripts/smoke.ts`.

## Launch

Primary (boots its own instance, leaves it running):

```bash
cd apps/desktop && bun run smoke --keep
```

- The script boots the app via `bun run dev` (vite-plugin-electron) with `REMOTE_DEBUGGING_PORT=9222`, then waits up to 90 s for the CDP page target titled `Bookmark`. Ready = the script prints `6/6 checks passed.` and `→ app left running with REMOTE_DEBUGGING_PORT=9222`.
- From an empty data dir the dev renderer boots the Evolu owner db fresh; first boot is slower but succeeds.
- **Cold-boot race**: the first run after a `pkill -9` can report false failures ("app renders ✗", add-button errors) because the DOM is read while React is still suspending on store boot. If smoke fails right after a kill, re-run once before hunting regressions. If boot times out with "waiting for the app window", a stale instance holds the single-instance lock — see Cleanup.
- Attach mode: if CDP `http://127.0.0.1:9222/json` already lists a page target titled `Bookmark`, smoke attaches to that instance instead of booting.
- Root `bun run dev` (turbo) also exposes CDP when `REMOTE_DEBUGGING_PORT=9222` is set (turbo `passThroughEnv`) and additionally starts the extension dev Chrome on :9223. Root dev needs a TTY — run it inside tmux (`REMOTE_DEBUGGING_PORT=9222 bun run dev` in a tmux session); under nohup/tty-less shells it dies silently ~30 s after boot.
- Production renderer (separate OPFS store from dev — writes do not mix): `cd apps/desktop && bun run build:renderer && bunx electron . --remote-debugging-port=9222 &`.
- Main-process iteration (electron/ source edits force vite-plugin-electron to restart Electron — the tty-less `bun run dev` that smoke spawns DIES on that restart): host dev in tmux instead — `tmux new-session -d -s bookmark 'cd apps/desktop && REMOTE_DEBUGGING_PORT=9222 bun run dev'` (retry once if tmux says "no server running"), then poll `http://127.0.0.1:9222/json` for the `Bookmark` page target and drive/attach as usual.
- Teardown for a smoke-booted instance: `pkill -9 -f Electron.app/Contents/MacOS` then verify with `pgrep -f Electron.app/Contents/MacOS` (empty). Plain `pkill Electron` can leave the browser process alive; the next boot then dies on the single-instance lock.

## Doctor

Run first whenever anything looks off:

```bash
cd apps/desktop && bun scripts/drive.ts --doctor
```

Read-only. Passes when CDP answers on :9222, a page target titled `Bookmark` exists, and the renderer is actually usable (body text shows the library UI, not a blank error boundary). It prints the app URL — `http://localhost:5173` means the dev renderer, `file://` means prod.

## Drive

The harness is CDP `Runtime.evaluate` against the page target's `webSocketDebuggerUrl`. `scripts/drive.ts` wraps the connection:

```bash
cd apps/desktop
bun scripts/drive.ts "window.__smoke ? window.__smoke.text() : document.body.innerText"
bun scripts/drive.ts --screenshot ../../apps/desktop/artifacts/collections/after.png
```

Prefer the stable handles below (aria labels, key shortcuts, sheet classes) over coordinates or index. React-controlled inputs must be set with the native setter + `input` event, then need an awaited tick before asserting:

```js
const setter = Object.getOwnPropertyDescriptor(
  window.HTMLInputElement.prototype,
  "value"
).set;
setter.call(el, "text");
el.dispatchEvent(new Event("input", { bubbles: true }));
```

Two DOM-reading traps: (1) cards use `content-visibility:auto`, so `body.innerText` omits off-screen cards — assert against `document.body.textContent` when checking whether a write landed; (2) React `onBlur` forms (inline collection forms) commit on `focusout` — a bare `el.blur()` may not fire it in a driven session; dispatch `new FocusEvent("focusout", { bubbles: true })`.

Stable handles (from the current renderer source — re-check on UI changes):

- Global keys (window keydown): `⌘K` palette · `⌘N` add sheet · `⇧⌘N` create root collection · `⌘G` toggle grid/list · `⌘,` settings · `Escape` closes sheet/palette.
- Toolbar: create button is `aria-label="New bookmark"` (round `+`, no text); the filter is collapsed at rest to `aria-label="Filter current view"` — click it (or press `⌘F`) and the `.tbar-filter` input mounts focused (Escape clears + collapses; it stays expanded while a term is set). Layout, compact density and sort order all live in one menu behind `aria-label="View options"`: open it, then click items by text inside `.menu-popup` (`Grid` / `List` close the menu; `Compact cards` is `menuitemcheckbox` and keeps it open; `Recently added` / `Title` / `URL` close it). Read the current setting off `[data-checked]` items, or the trigger's `data-on` (set when list view or compact is active).
- Sidebar: sections `aria-label="Library"` / `"Collections"` / `"Tags"`. Library rows are buttons with text `All bookmarks` / `Favorites` / `Archived`. Collections header has `aria-label="New collection"`; a collection row reveals on hover `aria-label="Rename collection <title>"` and `aria-label="New collection inside <title>"`; inline forms are inputs with placeholder `Collection name` (commit on Enter/blur, empty cancels, Escape cancels). Tag chips reveal `aria-label="Rename tag <name>"` / `"Delete tag <name>"`; delete needs a second click on the `Delete` confirm chip.
- Bookmark sheet: root `.bshell`, heading `.bhead h2` (`Add bookmark` / `Edit bookmark`), `aria-label="Close"`, inputs `.tfield`. Field order flips: ADD mode is `[0]=URL, [1]=Title`; EDIT mode is `[0]=Title, [1]=URL`. Footer `.bfoot button` by text: `Add bookmark` (disabled until title non-empty AND URL valid), `Cancel` (add) / `Archive`, `Copy link`, `Open` (edit).
- Cards: hover actions `aria-label="Add to favorites"` / `"Remove from favorites"`, `"Edit tags"`, `"Edit bookmark"`, `"Move bookmark"`, `"Trash bookmark"`; a trashed card shows a `Restore` button. Actions are hover-revealed but a direct JS `el.click()` works without simulating hover.
- Command palette: `.palette` root, input placeholder `Search or run a command…`, result rows `.p-row` (`.p-t` title, `.p-u` url), command rows `.pcmd` with texts `New bookmark`, `New collection`, `Toggle grid / list`, `Open settings`.
- Settings: panels headed `Sources`, `Sync`, `Appearance`; theme buttons `Light` / `Dark` / `System`; buttons `Rotate pairing token` and `Sync library to browsers`.
- DnD: drive the app's HTML5 handlers with synthetic DragEvents sharing one `DataTransfer` (`dataTransfer.setData("text/plain", …)` → dragstart on the card, dragover on the target ring, drop). dnd-kit wrappers can carry `aria-disabled` — click inner buttons via JS instead of Playwright-style actionability.

CDP clients in sandboxed shells cannot reach 127.0.0.1:9222 (egress is proxied/blocked) — run drive/smoke with the sandbox disabled.

## Evidence

Capture to `apps/desktop/artifacts/<feature>/` (gitignored; survives teardown):

- Screenshot: `bun scripts/drive.ts --screenshot artifacts/<feature>/<step>.png`.
- Native window appearance (macOS vibrancy): CDP screenshots capture the renderer layer only and can never prove it, and neither can `window-shot.ts` (`screencapture -l` flattens behind-window materials) — capture the full screen with the window frontmost and compare pixels across backdrops, per [features/native-window.md](features/native-window.md).
- DOM state: `bun scripts/drive.ts "document.body.innerText" > artifacts/<feature>/state.txt`.
- A `proof.md` logging every action (the exact JS/keys sent), the observed result, and links to the artifacts.

Proof standards: exercise the real user path — drive the UI, never `store.commit(...)` from the console (that skips the sheet, validation, and push pipeline). Capture the action and the resulting state, not just the final screen. Verify side effects alongside pixels: a written bookmark must appear in the grid text, a favorited card must show in the Favorites view, an app→browser push must land in the browser's bookmark tree. Never weaken a journey to make it pass; record an unreachable path with the attempted step and the unmet precondition.

## Cleanup

- Kill only what you started. If smoke booted the instance (`--keep` or its own boot), `pkill -9 -f Electron.app/Contents/MacOS` + `pgrep` verify. If you attached to an instance that was already running before your run, leave it running.
- If an instance you did not start is running and you need a clean boot, say so and ask before killing it.
- Never delete data dirs as routine cleanup. Clean-room wipe (destructive, user data): quit the app, then `rm -rf "$HOME/Library/Application Support/@bookmark/desktop"` and `rm -rf apps/desktop/node_modules/.vite`.
- Evidence in `apps/desktop/artifacts/` survives teardown — a cleanup that eats the proof is a failed run.

## Helpers

All live in `apps/desktop/scripts/`, run from `apps/desktop`:

- `smoke.ts` — 6-check core flow (render, sheet opens via ⌘N, disabled-until-valid, write lands, sheet closes, no exceptions). `bun run smoke` boots + tears down; `bun run smoke --keep` leaves the app up for further drives.
- `drive.ts` — CDP one-shot: `bun scripts/drive.ts --doctor`; `bun scripts/drive.ts "<js expression>"` (awaited, prints JSON); `bun scripts/drive.ts --screenshot <path>`.
- `window-shot.ts` — native-window capture (`bun scripts/window-shot.ts <out.png>`): locates the window via `window-discover.swift` (CGWindowList, exact title match), activates it first (occluded windows are paint-throttled → stale frames), then `screencapture -l`. Needs Screen Recording + Accessibility permissions for the calling terminal; first use pops TCC prompts. **Cannot judge macOS vibrancy**: `screencapture -l` composites the window's own surface and flattens behind-window materials to a static fill (proven 2026-11-16: identical pixels across white vs black backdrops in `-l` captures, live differential in full-screen captures of the same state). For vibrancy, capture the full screen (`screencapture -x`) with the window frontmost and sample patches — see [features/native-window.md](features/native-window.md).
- `window-discover.swift` — CGWindowList window lookup printing `{"num", "pid"}`; never run System Events for this (shared "Electron" process names + stale unix-id matching grabbed the wrong window once).
- `boot-forensics.ts` — boot-hang forensics runbook (realm census, wire capture). Only for diagnosing boot failures, not for feature proofs.

## Feature map

Read `features/README.md` first, then the matching feature file. A proof that drives one convenient entry point is incomplete when the map lists others.
