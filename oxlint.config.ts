import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

export default defineConfig({
  extends: [core],
  ignorePatterns: [
    ...core.ignorePatterns,
    ".agents/**",
    ".claude/**",
    "docs/**",
    "skills-lock.json",
    "scripts/evolu-spike/**",
  ],
  jsPlugins: ["@shadcn/lint"],
  overrides: [
    {
      files: ["apps/desktop/src/**/*.{ts,tsx}"],
      rules: {
        "shadcn/no-arbitrary-values": "error",
        "shadcn/no-restyle": ["error", { allow: ["layout"] }],
        "shadcn/no-unknown-classes": "error",
      },
    },
    {
      files: ["apps/desktop/src/ui/**/*.{ts,tsx}"],
      rules: {
        "shadcn/no-restyle": "off",
      },
    },
  ],
  settings: {
    shadcn: {
      componentImports: ["(^|/)ui/"],
      ui: "@/ui",
    },
  },
});
