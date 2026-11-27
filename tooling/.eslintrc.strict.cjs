"use strict";
module.exports = {
  root: true,
  env: { node: true, es2022: true },
  parserOptions: { ecmaVersion: 2022, sourceType: "module" },
  rules: {
    "strict": ["error", "global"],
    "no-implicit-globals": "error",
    "no-eval": "error",
    "no-implied-eval": "error",
    "eqeqeq": ["error", "always"],
    "no-unused-vars": ["error", { "args": "after-used" }],
    "no-console": "off"
  }
};
