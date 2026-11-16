# Extension sync

Extension sync pairs the desktop app with the browser extension (WXT, dev Chrome on CDP :9223): browser bookmarks flow to the app via sensor batches, and app-side additions flow back via actuator push. This is the app's core loop.

## Sub-features

- `sync-pair` pairs an extension profile to the app via a one-time token.
- `sync-browser-to-app` creates a browser bookmark and sees it land in the app grid.
- `sync-app-to-browser` pushes app additions into the browser's bookmark tree.
- `sync-removal` propagates a browser-side removal without collateral trashing (delta-aware sensor batches).

## How to get to it (user POV)

- Desktop: Settings (`⌘,` or gear) → `Sources` panel → `Rotate pairing token`.
- Extension: dev Chrome popup — token input `#pairing-token` (pairs via `chrome.runtime.sendMessage({ kind: "bmkPair", token })`).
- Extension: bookmarking in the dev Chrome sends sensor batches (500 ms debounce).
- Desktop: Settings → `Sync library to browsers` button (full push pass).

## Driving it with CDP

Preconditions:

- Desktop app running with CDP :9222 (baseline).
- Extension dev Chrome running with CDP :9223 (`cd apps/extension && bun run dev`; its throwaway profile persists at `apps/extension/.wxt/chrome-data`).
- Pairing token: `cat "$HOME/Library/Application Support/@bookmark/desktop/pairing-token"`.

- **Pair.** Settings → Sources → click `Rotate pairing token`; capture the "New token (shown once)" text by reading body text immediately after the click (diff against the pre-click token file to dodge stale reads). Paste it into the extension popup `#pairing-token` (drive the popup page on :9223). The app's extension status counter ticks up (`bridge.onExtensionStatus`).
- **Browser→app.** Open a `chrome://bookmarks` tab on :9223 and evaluate `chrome.bookmarks.create({ parentId: "1", title: "Verify <ts>", url: "https://example.com/verify-<ts>" })`. Within ~2 s the card lands in the app grid (poll body text on :9222).
- **App→browser.** In the app, add a bookmark ([Add a bookmark](./add-bookmark.md)), then click Settings → `Sync library to browsers`. The new bookmark appears in the browser's Bookmarks Bar (`chrome.bookmarks.getSubTree("1")` on :9223 shows the title).
- **Removal.** Delete the browser bookmark via `chrome.bookmarks.remove()` on :9223; the app trashes ONLY that mapped node — every other card survives.
- **Proof.** On the desktop side: screenshots + body-text dumps. On the browser side: `chrome.bookmarks.getSubTree` JSON dumps + screenshots of the popup/tree. All go to `artifacts/extension-sync/`.

## Gotchas

- The wxt throwaway profile persists at `apps/extension/.wxt/chrome-data` — same browserClientId across runs. Wipe it for a true clean-room run; a fresh profile always needs re-pairing.
- The token is shown once; capture it by diffing, not by trusting a stale file read.
- Chrome 156: `/json/new` needs PUT and ignores its `url=` param — create the tab, then `Page.navigate`.
- The extension talks to the gateway (ws://127.0.0.1:49871), not the relay (:49872) — the relay is only needed for multi-device LiveStore sync, not this feature.
- Root `bun run dev` (tmux, `REMOTE_DEBUGGING_PORT=9222`) starts BOTH apps + the extension Chrome; `apps/desktop`-only smoke boots only the desktop app.
- Sensor batches are deltas (created/updated/moved/removed per id). If a removed-only batch nukes unrelated browser-sourced bookmarks, that is the pre-fix regression — report it, do not work around it.
- CDP clients for :9223 need the sandbox disabled too.
