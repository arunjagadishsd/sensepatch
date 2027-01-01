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
    ".cloudflare/**",
    ".vinext/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "public/axe.min.js",
    "extension/axe.min.js",
  ]),
]);

export default eslintConfig;
