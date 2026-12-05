# Organize bookmarks

Organize bookmarks covers every state change on existing cards: edit title/URL in the sheet, favorite (star), trash via card action or sheet `Archive`, restore from the Archived view, tag assign/filter, and sort/view preferences.

## Sub-features

- `org-edit` edits title/URL via the card's hover actions → sheet (Title-first field order).
- `org-favorite` stars a card; it appears in the Favorites view and the sidebar count moves.
- `org-trash` trashes a card: it dims and leaves the current view; the Archived count rises.
- `org-restore` restores it from the Archived view; the card returns.
- `org-tags` assigns tags from the sheet's Tags field; chips render in the sidebar Tags section and filter the grid when clicked.
- `org-sort` re-sorts via the toolbar sort dropdown.
- `org-view` toggles grid/list via the segmented control or `⌘G`; persists via ui_prefs.

## How to get to it (user POV)

- Hover a card → circular actions top-right (star / tags / edit / move / trash).
- Sidebar → `Favorites` / `Archived` rows.
- Toolbar sort dropdown and grid/list segmented control.
- Sheet Tags field while a bookmark's sheet is open.

## Driving it with CDP

Preconditions:

- Baseline per [README](./README.md); at least one bookmark exists (create one via [Add a bookmark](./add-bookmark.md) if needed, titled `Verify <ts>`).
- Current view is `All bookmarks` (click the sidebar row by text).

- **Edit.** Find the card's edit action: `[...document.querySelectorAll('button[aria-label="Edit bookmark"]')][0]?.click()`. Sheet heading flips to `Edit bookmark`; `.tfield` order is `[0]=Title, [1]=URL` (REVERSE of add mode). Change the title to `Verify <ts> edited` (native-setter + input event), press Enter or blur. Card text updates; sheet may stay open — close with Escape.
- **Favorite.** Click `button[aria-label="Add to favorites"]`. Glyph turns amber (`text-amber-300` in its class list). Click the sidebar `Favorites` row; the card is listed; count pill matches.
- **Trash.** Back on `All bookmarks`, click `button[aria-label="Trash bookmark"]`. Card leaves the grid; sidebar `Archived` count increments.
- **Restore.** Click the sidebar `Archived` row; the trashed card renders dimmed with a `Restore` button. Click `Restore`. Card leaves Archived; return to `All bookmarks` to confirm.
- **Tag.** Open the card's sheet (`Edit bookmark`), type a unique tag name into the Tags field input and press Enter. A chip with the tag name renders in the sheet; close, and the chip appears in the sidebar Tags section. Click the chip: toolbar gains `#<tag>` chip and the grid filters to the tagged card. Click `button[aria-label^="Clear tag filter"]` to reset.
- **Sort + view.** Click `button[aria-label="View options"]`, then the `Title` item in the opened `.menu-popup` (menu closes on pick). Re-read card order. Reopen it and click the `List` item; the list replaces the grid (rows expose `aria-label="Archive bookmark"`, not `Trash bookmark`). Toggle back via `⌘G`.
- **Proof.** Screenshots at each state change into `artifacts/organize/`, body-text dumps after each mutation, `proof.md` with expressions + observed results.

## Gotchas

- Card actions are hover-revealed (`opacity-0 group-hover:opacity-100`) but `.click()` works without simulating hover — do not waste time on hover simulation.
- Action buttons are NOT inside the card's `<a>` — scope queries to the card's `<article>` (`p.closest('article').querySelector('button[aria-label="Trash bookmark"]')`).
- dnd-kit wrappers can carry `aria-disabled` → Playwright-style actionability fails on these buttons; use direct JS click.
- React commits need an awaited tick (~150–300 ms) after each action before asserting.
- The Trash action trashes the card immediately with NO confirm dialog; the sheet's `Archive` button does the same. There is no undo button — restoring is the undo.
- Sort assertions must read card order via `document.body.innerText` (card anchors have empty `textContent` — titles render outside the anchor element) rather than assume recency.
