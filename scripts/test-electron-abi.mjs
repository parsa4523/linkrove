// Runs better-sqlite3-touching vitest suites under Electron's Node runtime.
// postinstall (fix-sqlite-abi.mjs) rebuilds better-sqlite3 for Electron's ABI,
// so those suites fail under plain Bun/Node with a NODE_MODULE_VERSION mismatch.
// Usage: bun scripts/test-electron-abi.mjs [package-dir ...] (default: both).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const requireFromDesktop = createRequire(
  path.join(root, "apps", "desktop", "package.json")
);
const requireFromRoot = createRequire(path.join(root, "package.json"));

const electronBinary = requireFromDesktop("electron");
if (typeof electronBinary !== "string" || !existsSync(electronBinary)) {
  console.error("Electron binary not found (run bun install first)");
  process.exit(1);
}

const vitestPkgPath = requireFromRoot.resolve("vitest/package.json");
const vitestPkg = JSON.parse(readFileSync(vitestPkgPath, "utf-8"));
const vitestBin = path.resolve(
  path.dirname(vitestPkgPath),
  typeof vitestPkg.bin === "string" ? vitestPkg.bin : vitestPkg.bin.vitest
);

const packages =
  process.argv.length > 2
    ? process.argv.slice(2)
    : ["packages/ingest", "packages/server-core"];

let failed = false;
for (const pkg of packages) {
  console.log(`== ${pkg} ==`);
  const result = spawnSync(electronBinary, [vitestBin, "run"], {
    cwd: path.resolve(root, pkg),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "inherit",
  });
  if (result.error) {
    console.error(result.error);
    failed = true;
  } else if (result.status !== 0) {
    failed = true;
  }
}

if (failed) {
  process.exit(1);
}
