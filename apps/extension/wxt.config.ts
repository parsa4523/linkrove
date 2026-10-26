import { defineConfig } from "wxt";

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
//
// Manifest version follows the browser target: wxt builds MV3 for chrome and
// MV2 for firefox by default (`wxt build -b firefox` -> firefox-mv2). MV2
// manifest conversion (browser_action, host_permissions -> permissions) and
// the persistent background page are handled by wxt + the entrypoint options.
export default defineConfig({
  manifest: {
    description:
      "Two-way bookmark sync companion for the Bookmark desktop app.",
    host_permissions: ["ws://127.0.0.1:49871/*"],
    name: "Bookmark",
    permissions: ["alarms", "bookmarks", "storage"],
  },
  modules: ["@wxt-dev/module-react"],
});
