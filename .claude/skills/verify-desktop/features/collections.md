# Collections

Collections are the sidebar's folder tree: create (root or nested), rename inline, select as a view, and file bookmarks into them. Counts per collection show in each row.

## Sub-features

- `col-create-root` creates a root collection: header `+` button or `⇧⌘N` or palette `New collection`.
- `col-create-child` creates a nested collection from a row's hover `+` action.
- `col-rename` renames inline from the row's hover pencil action.
- `col-select` selects a collection; the toolbar title shows its name; the grid lists its children.
- `col-move` files a bookmark into a collection via the sheet's Collection picker.

## How to get to it (user POV)

- Sidebar `COLLECTIONS` section header `+` (aria-label `New collection`).
- `⇧⌘N` (creates a root collection named `New collection` immediately).
- ⌘K palette → `New collection`.
- Hover a collection row → pencil (`Rename collection <title>`) or `+` (`New collection inside <title>`).
- Collection picker inside the bookmark sheet.

## Driving it with CDP

Preconditions:

- Baseline per [README](./README.md); no collection named `Verify <ts>`.

- **Create via ⇧⌘N.** Run `bun scripts/drive.ts "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', metaKey: true, shiftKey: true, cancelable: true })); await new Promise(r => setTimeout(r, 300)); [...document.querySelectorAll('section[aria-label=\"Collections\"] button')].some(b => b.textContent.includes('New collection'))"`. Result `true`.
- **Rename.** Click the rename hover action for that row: `button[aria-label="Rename collection New collection"]`. An input with placeholder `Collection name` appears; set `Verify <ts>` via native setter and press Enter. The row now shows `Verify <ts>`.
- **Select.** Click the row button by text `Verify <ts>`. Toolbar `h1` reads `Verify <ts>` and the count pill reads `0`.
- **Create child.** Hover action `button[aria-label="New collection inside Verify <ts>"]`; fill the inline input with `Verify <ts> child`; Enter. Expand the parent row (chevron) if needed; the child row renders indented.
- **Move a bookmark.** Open a bookmark's edit sheet, drive the Collection picker (select the collection by name in the picker UI), commit. Select the collection view: the bookmark is listed there and gone from `All bookmarks` (All bookmarks shows every live bookmark — verify via the collection view + count instead).
- **Proof.** `--screenshot artifacts/collections/tree.png`, sidebar text dump, `proof.md`.

## Gotchas

- There is NO delete/trash affordance for collections in the UI — verify-created collections persist; always use timestamped names.
- ⇧⌘N creates instantly with the default title `New collection`; a second ⇧⌘N makes a second one. Do not assume uniqueness.
- Inline collection forms commit via React `onBlur`: `input.blur()` alone is unreliable in driven sessions — dispatch `new FocusEvent('focusout', { bubbles: true })` after focusing + setting the value. A synthetic Enter keydown does NOT submit the form.
- A newly created child collection renders only after expanding the parent row (click the row's chevron span) — expansion state starts collapsed and resets per run.
- The row's `textContent` is title + count concatenated (`Verify 2026-11-16T1646` + `0`); match with `.includes(title)`.
- Selecting a collection resets the active tag filter and switches the main view to bookmarks.
