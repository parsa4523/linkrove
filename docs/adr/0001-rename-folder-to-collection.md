# Rename folder to collection across UI and code

The project word for a grouping node is now "collection" everywhere: UI copy, desktop components, the LiveStore schema (`NodeKind` literal, `inCollection*` query names, formerly `inFolder*`), ingest types, and server-core ports. The extension wire protocol never carried a kind literal, so it is untouched. "Folder" survives only inside the ingest parsers as browser file-format vocabulary — Chromium's `raw.type`, Firefox folder types, and the MD5 checksum recipe that hashes the literal string to mirror `bookmark_codec.cc`; renaming those would break checksum parity with Chromium.

We cut hard rather than carry legacy: the `"folder"` literal is removed outright and all existing data (local LiveStore stores, relay `eventlog_v1{storeId}` tables) is wiped once, manually, at cutover. Next boot re-ingests bookmarks and structure from browsers and the extension. Accepted one-time losses: favorites, tags, in-app-created collections, UI prefs (decided 2026-11-14).

## Considered Options

- **UI-only rename, domain keeps "folder"** — rejected: one word wanted throughout; a dual vocabulary would have needed its own ADR.
- **Widen `NodeKind` and normalize legacy payloads at replay** — LiveStore decodes stored payloads against the current schema, so widening the union would have kept old eventlogs replayable with a normalizing materializer. Rejected: preferred losing one-time data over shipping legacy normalization code.

## Consequences

- One-time manual wipe at cutover; no reset or migration code ships.
- Replaying a pre-rename eventlog would hard-fail (`MaterializeError`); unreachable after the wipe.
