import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "dist/**",
    ".wrangler/**",
    "workers/cron/dist/**",
    "next-env.d.ts",
    "api/**",
    "src/**",
    "vite.config.ts",
    "vitest.config.ts",
    "scripts/**",
    "public/vendor/**",
    // Local audit tooling, not shipped and not linted
    ".security-audit/**",
    "tests/**",
    "*.config.js",
    "*.config.mjs",
    "*.config.ts",
    "jest.config.js",
    "playwright.config.ts",
    "postcss.config.mjs",
    "wrangler.toml",
  ]),
]);

export default eslintConfig;
