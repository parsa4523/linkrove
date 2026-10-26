import { schema } from "@bookmark/schema/livestore/schema";
import { makeBookmarkSyncBackend } from "@bookmark/sync/client";
// LiveStore leader worker entry. Runs in its own JS context: only the schema
// and the sync client (both worker-safe, no react/node imports) are reachable.
// The optional relay URL is passed as a `syncUrl` query parameter on the
// worker script URL by src/livestore/store.ts (workers cannot reach the
// preload bridge, and makeWorker is called at module init).
import { makeWorker } from "@livestore/adapter-web/worker";

const SYNC_URL_PARAM = "syncUrl";

const relayUrl = new URLSearchParams(self.location.search).get(SYNC_URL_PARAM);

if (relayUrl === null) {
  makeWorker({ schema });
} else {
  makeWorker({
    schema,
    sync: { backend: makeBookmarkSyncBackend({ url: relayUrl }) },
  });
}
