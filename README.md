![Linkrove — Your bookmarks, local-first.](assets/banner.png)

# Linkrove

A local-first bookmark library that lives on your devices, not in someone else's cloud.

Linkrove mirrors the bookmarks from your browsers into one searchable desktop library, lets you organize them with collections and tags, and syncs that library between your own machines with end-to-end encryption. There is no account and no server to trust: the sync relay only ever sees ciphertext.

> **Status: pre-alpha.** Linkrove is in early development (`v0.1.0-alpha.1`). Expect rough edges and breaking changes. Supports macOS, Linux, and Windows; see [Platform notes](#platform-notes).

## Features

- **One library for every browser.** A browser extension captures your bookmarks from Chromium-based browsers and Firefox into a single Library.
- **Organize your way.** Collections (nestable), flat tags, favorites, and an Archived view for anything you want out of sight but not gone. A command palette makes everything keyboard-reachable.
- **Your edits stay yours.** Changes made in Linkrove never touch the bookmarks stored in your browser. Capture is add-only.
- **Local-first.** Your library is an encrypted database on your machine. Everything works offline.
- **Private sync between your own devices.** Pair devices over Wi-Fi (mDNS) or Tailscale with QR / short-code verification. Data is end-to-end encrypted ([Evolu](https://www.evolu.dev/)); the embedded relay stores ciphertext only.
- **Backup and restore.** Export your library to a file and merge it back in at any time.
- **Rich cards.** Covers, favicons and page metadata are fetched and cached locally.

## How it works

Data flows one way from browsers into the app; device-to-device sync goes through the desktop app's main process.

```
Browser extension ──WebSocket (127.0.0.1)──> Desktop app (Electron main)
        add-only capture                          │
                                                  ▼
                                   Encrypted Evolu database (renderer)
                                                  ▲
                          encrypted sync over WSS │ (paired devices only)
                                                  ▼
                              Your other devices running Linkrove
```

See [AGENTS.md](AGENTS.md) for the full architecture and invariants, [GLOSSARY.md](GLOSSARY.md) for the project's vocabulary, [docs/adr](docs/adr) for design decisions, and [docs/implementation-notes.md](docs/implementation-notes.md) for the protocol and sync contracts.

## Repository layout

Bun workspaces + Turborepo monorepo, written in TypeScript on [Effect 4](https://effect.website/) and Evolu 2.

| Path | What it is |
| --- | --- |
| `apps/desktop` | The Electron app: main process, preload, React renderer |
| `apps/extension` | The browser extension ([WXT](https://wxt.dev/)) |
| `packages/schema` | Evolu schema, queries, write builders, backup |
| `packages/extension-protocol` | Wire protocol between the extension and the app |
| `packages/ingest` | Browser bookmark tree diffing (add-only, idempotent) |
| `packages/server-core` | Shared Effect services for the main process: extension gateway, relay, peer sync, pairing |
| `packages/config` | Shared TypeScript config |

## Getting started

Prerequisites: [Bun](https://bun.sh/) and a recent Node.js toolchain.

```bash
git clone https://github.com/parsa4523/linkrove.git
cd linkrove
bun install        # also rebuilds better-sqlite3 for Electron's ABI
bun run dev        # desktop app + a throwaway browser with the extension loaded
```

Other useful commands:

```bash
bun run dev:desktop     # desktop app only
bun run dev:extension   # extension dev browser only
bun run build           # build everything
bun run check-types     # type-check every package
bun run test            # run all tests
bun run check           # lint (Ultracite)
bun run fix             # format and auto-fix
```

Some `server-core` tests touch `better-sqlite3`, which is left on Electron's ABI after install. Run those with `bun run test:electron`. To boot the real app and drive it over CDP, run `bun run smoke` in `apps/desktop`.

## Platform notes

- **Desktop:** macOS (ZIP), Linux (`.deb`), and Windows (Squirrel).
- **Peer sync:** Uses `@evolu/nodejs`'s native SQLite addon on macOS and Linux, and automatically falls back to `@evolu/sqlite-wasm` (persisted via a `node:fs` SahPool) on Windows so peer sync works across all three platforms.
- **Browser extension:** Chromium-based browsers (MV3) and Firefox (MV2).

## Contributing

Issues and pull requests are welcome. Before opening a PR:

1. Run `bun run check-types`, `bun run test` and `bun run fix`.
2. Use the project vocabulary: **collection** (never "folder"), **archived** (never "trash"), **bookmark** (never "link" or "entry"). See [GLOSSARY.md](GLOSSARY.md).
3. Read [docs/implementation-notes.md](docs/implementation-notes.md) before changing a protocol, schema or sync surface, and update it when a contract changes.

## License

[Apache License 2.0](LICENSE)
