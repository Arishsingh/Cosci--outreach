#!/usr/bin/env node
"use strict";

/**
 * Runs every suite and summarises. The UI suite needs a real window, so it runs
 * under Electron; the rest are plain Node.
 *   npm test
 */

const { spawnSync } = require("child_process");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ELECTRON = path.join(ROOT, "node_modules", ".bin", "electron");

const SUITES = [
  { name: "leads     ", file: "leads.test.js", runner: "node" },
  { name: "message   ", file: "message.test.js", runner: "node" },
  { name: "campaign  ", file: "campaign.test.js", runner: "node" },
  { name: "ui        ", file: "ui.test.js", runner: "electron" },
];

let failed = 0;
const summary = [];

for (const suite of SUITES) {
  const cmd = suite.runner === "electron" ? ELECTRON : process.execPath;
  console.log(`\n\x1b[1m── ${suite.file} ──\x1b[0m`);

  const res = spawnSync(cmd, [path.join(__dirname, suite.file)], { cwd: ROOT, encoding: "utf8" });
  // Electron chatters on stderr; only the suite's own stdout matters.
  const out = (res.stdout || "").split("\n").filter((l) => !l.startsWith("[")).join("\n");
  process.stdout.write(out);

  const passes = (out.match(/^PASS/gm) || []).length;
  const fails = (out.match(/^FAIL/gm) || []).length;
  if (res.status !== 0) failed++;
  summary.push(
    `${suite.name} ${res.status === 0 ? "\x1b[32mok\x1b[0m  " : "\x1b[31mFAIL\x1b[0m"} ${passes} passed${fails ? `, ${fails} failed` : ""}`
  );
}

console.log("\n\x1b[1m── summary ──\x1b[0m");
summary.forEach((l) => console.log("  " + l));
console.log(failed ? `\n\x1b[31m${failed} suite(s) failed\x1b[0m` : "\n\x1b[32mAll suites passed\x1b[0m");
process.exit(failed ? 1 : 0);
