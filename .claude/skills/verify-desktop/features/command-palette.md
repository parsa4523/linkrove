# Command palette

The ⌘K palette searches every bookmark by title + URL and runs commands (`New bookmark`, `New collection`, `Toggle grid / list`, `Open settings`). Selecting a bookmark row opens its URL; selecting a command runs it.

## Sub-features

- `pal-open` opens from `⌘K` or the sidebar `Search bookmarks…` button; closes on Escape / backdrop / selection.
- `pal-search` filters rows live by title and URL substring.
- `pal-open-url` opens the selected bookmark's URL outside the app (window.open).
- `pal-commands` runs `New bookmark`, `New collection`, `Toggle grid / list`, `Open settings`.

## How to get to it (user POV)

- Press `⌘K` (any view).
- Click the sidebar `Search bookmarks…` button.

## Driving it with CDP

Preconditions:

- Baseline per [README](./README.md); at least one bookmark exists (title `Verify <ts>`, URL `https://example.com/verify-<ts>`).

- **Open.** `bun scripts/drive.ts "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, cancelable: true })); await new Promise(r => setTimeout(r, 200)); document.querySelector('.palette') !== null"`. Result `true`; placeholder reads `Search or run a command…`.
- **Search.** Type via native setter on the palette input + input event with a unique substring of the verify bookmark's title. The `.p-row` list narrows to it (`.p-t` shows the title, `.p-u` the URL). An empty query state with no matches shows `No matching bookmarks.`.
- **Open URL.** Selecting a row calls `window.open(url, '_blank', 'noopener')` — in Electron this opens outside the page. Prove selection worked by asserting the palette closed (`document.querySelector('.palette') === null`); opening behavior itself is environment-dependent (see Gotchas).
- **Commands.** Clear the query, open again: `.pcmd` rows include `New bookmark`, `New collection`, `Toggle grid / list`, `Open settings`. Drive `Toggle grid / list` (click the `.pcmd` by text): the layout flips. There is no inline view toggle in the toolbar any more — confirm via `button[aria-label="View options"]` gaining `data-on` when list is active, or open it and read which of `Grid` / `List` carries `data-checked`.
- **Proof.** Screenshot of the open palette into `artifacts/command-palette/`, text dumps, `proof.md`.

## Gotchas

- The palette input is a cmdk `Command.Input` — the native-setter + `input` event works for filtering.
- Row selection closes the palette first; assert closure as the observable, since the opened URL lands in a system browser or Electron child window depending on the main-process window-open handler.
- `Archive selection` command row is disabled (`aria-disabled`) — selecting it is a no-op by design (no multi-select yet).
- Escape handling lives on the cmdk root; dispatch the keydown on window with the palette open.
- A bookmark must have a URL to appear in search results (collections never do).
