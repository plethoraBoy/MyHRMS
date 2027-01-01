import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Pervasive in this codebase; typing these incrementally is a separate effort.
      "@typescript-eslint/no-explicit-any": "off",
      // This codebase intentionally syncs state from effects (hydration gates, query->form).
      "react-hooks/set-state-in-effect": "off",
      // New compiler-oriented rules are noisy against established patterns here.
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/immutability": "off",
      "react-hooks/incompatible-library": "off",
      "react-hooks/preserve-manual-memoization": "off",
      // Exhaustive-deps is useful but this codebase has many intentional omissions;
      // keep signal by not disabling core rules-of-hooks (still on via nextVitals).
      "react-hooks/exhaustive-deps": "off",
      // Allow underscore-prefixed unused args/vars (common convention).
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
