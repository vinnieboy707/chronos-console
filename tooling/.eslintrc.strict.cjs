// PURPOSE: Eslintrc.strict module or file in chronos-console.
"use strict";
// Strict preset for every active .js/.mjs/.cjs file. Retired history copies and
// integrity fixtures are not executable product code; everything else is linted.
module.exports = {
  root: true,
  env: { node: true, browser: true, es2022: true },
  parserOptions: { ecmaVersion: 2022, sourceType: "script" },
  plugins: ["chronos"],
  // apps/ and chronos-arb-contracts/ are git-ignored local folders (the portal project and another chat's clone): not tracked here.
  ignorePatterns: ["node_modules/", "history/", "tooling/integrity-fixtures/", "**/vendor/**", "**/data/**", "apps/", "chronos-arb-contracts/"],
  rules: {
    "strict": ["error", "global"],
    "no-undef": "error",
    "no-implicit-globals": "error",
    "no-eval": "error",
    "no-implied-eval": "error",
    "eqeqeq": ["error", "always"],
    "no-unused-vars": ["error", { "args": "after-used", "argsIgnorePattern": "^_", "varsIgnorePattern": "^_" }],
    "no-console": "off",
    "no-empty": ["error", { "allowEmptyCatch": false }],
    "no-unreachable": "error",
    "no-dupe-keys": "error",
    "no-dupe-args": "error",
    "no-func-assign": "error",
    "no-unsafe-negation": "error",
    "no-unsafe-optional-chaining": "error",
    "no-fallthrough": "error",
    "no-warning-comments": ["warn", { "terms": ["todo", "fixme", "xxx", "hack"], "location": "start" }],
    "chronos/no-empty-catch": "error",
    "chronos/no-swallowed-promise": "error",
    "chronos/no-floating-promise": "error"
  },
  overrides: [
    { files: ["**/*.mjs"], parserOptions: { sourceType: "module" }, rules: { "strict": ["error", "never"] } },
    { files: ["deploy/worker.js"], parserOptions: { sourceType: "module" }, rules: { "strict": ["error", "never"] } }
  ]
};
