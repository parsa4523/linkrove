import { mkdirSync } from "node:fs";
import path from "node:path";

import { defineConfig } from "wxt";

const chromeProfileDir = path.resolve(import.meta.dirname, ".wxt/chrome-data");
mkdirSync(chromeProfileDir, { recursive: true });

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
//
// Manifest version follows the browser target: wxt builds MV3 for chrome and
// MV2 for firefox by default (`wxt build -b firefox` -> firefox-mv2). MV2
// manifest conversion (browser_action, host_permissions -> permissions) and
// the persistent background page are handled by wxt + the entrypoint options.
export default defineConfig({
  manifest: {
    description: "Capture bookmarks into the Linkrove desktop app.",
    name: "Linkrove",
    permissions: ["alarms", "bookmarks", "storage"],
  },
  modules: ["@wxt-dev/module-react"],
  webExt: {
    chromiumProfile: chromeProfileDir,
    keepProfileChanges: true,
  },
  zip: {
    name: "linkrove-extension",
  },
});
