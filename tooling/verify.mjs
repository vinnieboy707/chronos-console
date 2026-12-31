#!/usr/bin/env node
// PURPOSE: One command per repo: strict lint, strict TypeScript, strict checks and the full test suite.
// One command per repo: strict lint, strict TypeScript, strict checks and the full test suite.
// Any non-zero exit, warning or missing tool stops the run with a non-zero exit.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TOOLING = dirname(fileURLToPath(import.meta.url));
const ROOT = process.cwd();
const CONSOLE = join(ROOT, "ingest", "chronos-console");
const ESLINT = join(TOOLING, "node_modules", ".bin", "eslint");
const TSC = join(TOOLING, "node_modules", ".bin", "tsc");
const MODE = process.argv[2] || "verify";

function run(label, command, args, cwd) {
  console.log(`\n[verify] ${label}: ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env: process.env });
  if (result.error) {
    console.error(`[verify] ${label} FAILED: ${result.error.message}`);
    return 1;
  }
  const code = result.status === null ? 1 : result.status;
  console.log(`[verify] ${label} ${code === 0 ? "PASS" : "FAIL"} (exit ${code})`);
  return code;
}

function lint() {
  if (!existsSync(ESLINT)) { console.error("[verify] eslint is not installed; run npm ci in tooling"); return 1; }
  return run("lint", ESLINT, [
    "--no-eslintrc", "-c", join(TOOLING, ".eslintrc.strict.cjs"),
    "--max-warnings", "0", "--ext", ".js,.mjs,.cjs", "."
  ], ROOT);
}
function typecheck() {
  if (!existsSync(TSC)) { console.error("[verify] typescript is not installed; run npm ci in tooling"); return 1; }
  return run("typecheck", TSC, ["-p", join(TOOLING, "jsconfig.strict.json"), "--noEmit"], ROOT);
}
function strict() {
  const checks = [
    ["strict silent-failure audit", process.execPath, [join(ROOT, ".agents", "handoff.mjs"), "audit", "--all"], ROOT],
    ["audit strict", process.execPath, [join(TOOLING, "audit.mjs"), "--strict"], ROOT],
    ["tiers", process.execPath, [join(TOOLING, "lib", "tiers.mjs")], ROOT],
    ["agent rules", process.execPath, [join(ROOT, "scripts", "check-agent-rules.mjs")], ROOT],
    ["rule tests", process.execPath, [join(ROOT, "scripts", "check-rule-tests.mjs")], ROOT],
    ["console strict", process.execPath, ["--require", "./test/isolate.cjs", "--test", "test/strict.test.cjs"], CONSOLE]
  ];
  for (const [label, cmd, args, cwd] of checks) {
    const code = run(label, cmd, args, cwd);
    if (code !== 0) return code;
  }
  return 0;
}
function standards() {
  const gates = [
    ['stats gate', join(TOOLING, 'lib', 'stats-gate.mjs')],
    ['known-errors ledger', join(TOOLING, 'lib', 'known-errors.mjs')],
    ['money plan', join(TOOLING, 'lib', 'money-plan.mjs')],
    ['webhook routing', join(TOOLING, 'lib', 'webhook-routing.mjs')],
    ['rate budget', join(TOOLING, 'lib', 'rate-budget.mjs')],
    ['proof register', join(TOOLING, 'lib', 'proof-register.mjs')],
    ['self-maintain', join(TOOLING, 'lib', 'self-maintain.mjs'), '--check']
  ];
  for (const [label, file, ...extra] of gates) {
    const code = run(label, process.execPath, [file, ...extra], ROOT);
    if (code !== 0) return code;
  }
  return 0;
}
function test() {
  if (!existsSync(join(CONSOLE, "package.json"))) { console.error("[verify] ingest/chronos-console/package.json is missing"); return 1; }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  let code = run("console tests", npm, ["test"], CONSOLE);
  if (code !== 0) return code;
  return run("verify gate proof", process.execPath, ["--test", join(TOOLING, "test", "verify-gate.test.cjs")], ROOT);
}

let code = 0;
if (MODE === "lint") code = lint();
else if (MODE === "typecheck") code = typecheck();
else if (MODE === "strict") code = strict();
else if (MODE === "standards") code = standards();
else if (MODE === "test") code = test();
else if (MODE === "verify") {
  for (const step of [lint, typecheck, strict, standards, test]) {
    code = step();
    if (code !== 0) break;
  }
} else {
  console.error("usage: node tooling/verify.mjs [lint|typecheck|strict|standards|test|verify]");
  code = 2;
}
process.exitCode = code;
