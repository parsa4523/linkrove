// Rebuilds better-sqlite3 for Electron's Node ABI on macOS, Linux, and Windows.
// bun install restores the standard Node-ABI prebuild by default, while desktop
// main and the Electron-ABI test runner execute under Electron's Node runtime.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const requireFromDesktop = createRequire(
  path.join(root, "apps", "desktop", "package.json")
);

const electronPkg = JSON.parse(
  readFileSync(requireFromDesktop.resolve("electron/package.json"), "utf-8")
);
const target = electronPkg.version;
if (typeof target !== "string" || target.length === 0) {
  console.error("Unable to determine Electron version from apps/desktop");
  process.exit(1);
}

// Ensure Electron's binary is downloaded once during install so parallel
// test/build tasks never race inside electron's lazy download on first require.
const electronBinary = requireFromDesktop("electron");
if (typeof electronBinary !== "string" || electronBinary.length === 0) {
  console.error("Unable to resolve Electron binary from apps/desktop");
  process.exit(1);
}

const sqlitePkgPath = requireFromDesktop.resolve("better-sqlite3/package.json");
const sqliteDir = path.dirname(sqlitePkgPath);
const requireFromSqlite = createRequire(sqlitePkgPath);
const prebuildPkgPath = requireFromSqlite.resolve(
  "prebuild-install/package.json"
);
const prebuildPkg = JSON.parse(readFileSync(prebuildPkgPath, "utf-8"));
const prebuildBin = path.resolve(
  path.dirname(prebuildPkgPath),
  typeof prebuildPkg.bin === "string"
    ? prebuildPkg.bin
    : prebuildPkg.bin["prebuild-install"]
);

const result = spawnSync(
  process.execPath,
  [
    prebuildBin,
    "--runtime",
    "electron",
    "--target",
    target,
    "--arch",
    process.arch,
  ],
  {
    cwd: sqliteDir,
    stdio: "inherit",
  }
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

console.log(
  `better-sqlite3 rebuilt for electron@${target} (${process.platform}-${process.arch})`
);
