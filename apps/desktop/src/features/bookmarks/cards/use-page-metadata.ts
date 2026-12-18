// Page-metadata loader: asks the main process (via the IPC bridge) to fetch
// + extract a bookmark URL's page metadata (title/description/image/logo).
// Results and in-flight requests are module-cached so a grid of many cards
// dedupes; the shared resource caps concurrent fetches at 6. Plain-browser
// dev (bridge stub) resolves null and cards fall back to their gradient art.
// SQLite persistence lives in the main process (page_metadata, 7-day TTL).
import type { PageMetadata } from "@linkrove/extension-protocol";

import { bookmarkBridge } from "../../../lib/bridge";
import { createCachedResource } from "../../../lib/use-bridge-resource";

const metadata = createCachedResource<PageMetadata>(
  (url) => bookmarkBridge().fetchPageMetadata(url),
  { maxConcurrent: 6 }
);

export const usePageMetadata = metadata.use;
export const usePageMetadataState = metadata.useState;
