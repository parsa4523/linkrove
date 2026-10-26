// @bookmark/ingest entry point. Concrete modules live at the exports-map
// paths: ./diff (treeDiff), ./parsers (chromium/firefox/safari), ./registry
// (macOS source discovery). This file stays a concrete module, not a barrel.
export const INGEST_PKG_VERSION = 1;
