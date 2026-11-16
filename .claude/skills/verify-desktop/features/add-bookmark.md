# Add a bookmark

Add bookmark saves a URL + title into the library through the side-sheet: open the sheet, watch the form gate on a valid URL, commit, and see the card land in the grid with the sheet closed.

## Sub-features

- `add-open` opens the sheet from every entry point (toolbar, ⌘N, palette, empty state).
- `add-validate` disables the footer button until title is non-empty and URL is valid.
- `add-commit` writes the bookmark; the card renders in the grid and the sheet closes.
- `add-cancel` discards: Cancel button, Escape, or the Close (×) button — no card appears.
- `add-autotitle` fills the title once page metadata for a valid URL arrives ("Fetched from page" chip).

## How to get to it (user POV)

- Choose the `New` button in the toolbar (accent button, no aria-label).
- Press `⌘N`.
- Choose `New bookmark` in the ⌘K palette Commands section.
- On an empty library, choose the `Add bookmark` button inside the empty-state.

## Driving it with CDP

Preconditions:

- Baseline per [README](./README.md): instance healthy, `--doctor` passes.
- No bookmark titled `Verify <timestamp>` exists.

- **Open sheet (⌘N path).** Dispatch the app's key event and confirm the sheet mounted. Run `bun scripts/drive.ts "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', metaKey: true, cancelable: true })); await new Promise(r => setTimeout(r, 300)); document.querySelector('.bshell') !== null"`. Result `true` and `.bhead h2` reads `Add bookmark`.
- **Gate check.** The footer button starts disabled. Run `bun scripts/drive.ts "document.querySelector('.bfoot button:last-child').disabled"`. Result `true`.
- **Fill fields.** ADD mode field order is URL first, Title second. Run the fill helper twice via the native-setter pattern (SKILL Drive section) with `https://example.com/verify-<ts>` and a title `Verify <ts>`. The footer button flips to enabled.
- **Commit.** Click the `Add bookmark` footer button (`.bfoot button` by text). The sheet unmounts within ~5 s and `document.body.innerText` contains the title.
- **Second view.** Switch to Favorites and back (sidebar buttons by text) and confirm the title still renders — store write, not just a transient render.
- **Cancel path.** Reopen the sheet, type into fields, click `Cancel`; confirm `.bshell` is gone and the grid text does NOT contain the typed title.
- **Proof.** `bun scripts/drive.ts --screenshot artifacts/add-bookmark/card.png` after commit, plus a `state.txt` body-text dump, plus `proof.md` logging every expression and result.

## Gotchas

- The sheet mounts lazily; poll for `.bshell` (300 ms steps) instead of a fixed sleep.
- `.tfield` order flips between add and edit modes — add is `[0]=URL, [1]=Title`.
- The URL field is `autoFocus`; dispatching ⌘N then immediately reading the input's value can race the mount.
- Once metadata fetch completes, the title field can be overwritten by the fetched title while `autoTitle` is active — assert on your typed value only if the fetch cannot resolve (example.com resolves! use a timestamped title and re-read the field before clicking Add).
- Example.com metadata fetch is real network I/O; offline it stays null and the typed title stands.
