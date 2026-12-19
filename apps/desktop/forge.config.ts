import { cpSync, existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import { MakerDeb } from "@electron-forge/maker-deb";
import { MakerSquirrel } from "@electron-forge/maker-squirrel";
import { MakerZIP } from "@electron-forge/maker-zip";
import { AutoUnpackNativesPlugin } from "@electron-forge/plugin-auto-unpack-natives";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { VitePlugin } from "@electron-forge/plugin-vite";
import type { ForgeConfig } from "@electron-forge/shared-types";
import { FuseV1Options, FuseVersion } from "@electron/fuses";

import { MAIN_EXTERNAL_PACKAGES } from "./vite.main.config.ts";

// Forge's Vite plugin ignores /node_modules by default and Bun's isolated .bun
// linker breaks packager pruning, so we materialize only MAIN_EXTERNAL_PACKAGES'
// transitive closure into the staged buildPath/node_modules before ASAR packing
// and native unpacking.

interface PackageManifest {
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

const resolvePackageDir = (name: string, fromDir: string): string | null => {
  let cursor = path.resolve(fromDir);
  while (true) {
    const candidate = path.join(cursor, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) {
      return realpathSync(candidate);
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return null;
    }
    cursor = parent;
  }
};

const readManifest = (pkgDir: string): PackageManifest =>
  JSON.parse(
    readFileSync(path.join(pkgDir, "package.json"), "utf-8")
  ) as PackageManifest;

const copyExternalClosure = (projectDir: string, buildPath: string): void => {
  const topLevelRealPath = new Map<string, string>();
  const visitedTargets = new Set<string>();

  const copyPackage = (
    name: string,
    fromDir: string,
    parentDestDir: string
  ): void => {
    const realDir = resolvePackageDir(name, fromDir);
    if (realDir === null) {
      return;
    }
    const existingTop = topLevelRealPath.get(name);
    let destDir: string;
    if (existingTop === undefined || existingTop === realDir) {
      topLevelRealPath.set(name, realDir);
      destDir = path.join(buildPath, "node_modules", name);
    } else {
      destDir = path.join(parentDestDir, "node_modules", name);
    }

    if (visitedTargets.has(destDir)) {
      return;
    }
    visitedTargets.add(destDir);

    cpSync(realDir, destDir, {
      filter: (src) =>
        src === realDir ||
        !path.relative(realDir, src).split(path.sep).includes("node_modules"),
      recursive: true,
    });

    const manifest = readManifest(realDir);
    const depNames = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ];
    for (const depName of depNames) {
      copyPackage(depName, realDir, destDir);
    }
  };

  for (const pkg of MAIN_EXTERNAL_PACKAGES) {
    copyPackage(pkg, projectDir, buildPath);
  }
};

const config: ForgeConfig = {
  hooks: {
    packageAfterCopy: (_forgeConfig, buildPath) => {
      copyExternalClosure(import.meta.dirname, buildPath);
      return Promise.resolve();
    },
  },
  makers: [
    new MakerSquirrel({
      authors: "Linkrove",
      name: "Linkrove",
    }),
    new MakerZIP({}, ["darwin"]),
    new MakerDeb({
      options: {
        bin: "Linkrove",
        icon: "./build/icon.png",
        maintainer: "Linkrove",
        name: "linkrove",
        productName: "Linkrove",
      },
    }),
  ],
  packagerConfig: {
    appBundleId: "com.linkrove.desktop",
    asar: true,
    executableName: "Linkrove",
    extendInfo: {
      NSBonjourServices: ["_linkrove._tcp"],
      NSLocalNetworkUsageDescription:
        "Linkrove uses local network discovery to find and sync with your other devices on the same Wi-Fi.",
    },
    icon: "./build/icon",
    name: "Linkrove",
    prune: false,
  },
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      build: [
        {
          config: "vite.main.config.ts",
          entry: "electron/main/index.ts",
          target: "main",
        },
        {
          config: "vite.preload.config.ts",
          entry: "electron/preload/index.ts",
          target: "preload",
        },
      ],
      hotRestart: true,
      renderer: [
        {
          config: "vite.renderer.config.ts",
          name: "main_window",
        },
      ],
    }),
    new FusesPlugin({
      strictlyRequireAllFuses: true,
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
      [FuseV1Options.WasmTrapHandlers]: true,
    }),
  ],
  rebuildConfig: {},
};

export default config;
