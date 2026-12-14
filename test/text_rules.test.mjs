// Public text rules and consistency between action.yml, the code and the README.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { INPUT_NAMES } from "../src/github.mjs";
import { renderReport } from "../src/render.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
// Words our own public text never uses (built from parts so this file does not trip its own check).
const BANNED = [["sa", "fe"], ["guaran", "tee"], ["fir", "st"], ["on", "ly"], ["be", "st"], ["#", "1"], ["would have ", "prevented"], ["certi", "fied"]].map((p) => p.join(""));
const bannedRe = new RegExp(`(^|[^A-Za-z0-9_])(${BANNED.map((w) => w.replace(/[#]/g, "\\#")).join("|")})(?![A-Za-z0-9_])`, "i");

function publicFiles() {
  const out = ["README.md", "action.yml", "examples/workflow.yml", "LICENSE", "package.json"];
  for (const f of readdirSync(join(ROOT, "src"))) out.push(`src/${f}`);
  for (const f of ["RESULT.md"]) {
    try {
      read(f);
      out.push(f);
    } catch {
      /* not written yet */
    }
  }
  return out;
}

test("public text uses none of the banned words", () => {
  for (const f of publicFiles()) {
    read(f).split("\n").forEach((line, i) => {
      assert.doesNotMatch(line, bannedRe, `${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
});

test("the report template itself (no service text) uses none of the banned words", () => {
  const summary = {
    results: [
      { status: "no_flags_found", address: "0x" + "7".repeat(39) + "1", chain: 8453, how: "default-chain", file: "a.json", line: 1, alsoAt: [], answer: { not_checked: ["x"], checked_at_block: 1 }, reason: "r", signed: true, attempts: 1 },
      { status: "not_finished", soFar: "caution", address: "0x" + "7".repeat(39) + "2", chain: 1, how: "file path", file: "b.json", line: 2, alsoAt: [], answer: { not_checked: ["x"] }, reason: "r", signed: false, attempts: 2 },
      { status: "error", address: "0x" + "7".repeat(39) + "3", chain: 10, how: "x", file: "c", line: 3, alsoAt: [], answer: null, error: "HTTP 503" },
      { status: "over_cap", address: "0x" + "7".repeat(39) + "4", chain: 10, how: "x", file: "c", line: 4, alsoAt: [], answer: null, error: "over the per-run cap of 10" },
    ],
    skipped: [{ address: "0x" + "0".repeat(40), file: "d", line: 1, alsoAt: [], reason: "zero address", badChecksum: false }],
    removedOnly: [{}],
    excludedFiles: ["t"],
    stats: { longLinesSkipped: 1 },
    counts: { stop: 0, caution: 0, no_flags_found: 1, not_finished: 1, error: 1, over_cap: 1 },
    badChecksums: 1,
    failed: false,
    failReasons: [],
    cap: 10,
    modeText: "free tier without a key (remote MCP; condensed answers; 30 checks a day per IP)",
    failOnText: "stop",
  };
  const md = renderReport(summary);
  md.split("\n").forEach((line) => assert.doesNotMatch(line, bannedRe, line));
  assert.match(md, /no flags found in the checks that ran/);
  assert.match(md, /not finished \(caution so far\)/);
});

test("action.yml inputs = the inputs the code reads; runtime node24; outputs written by main", () => {
  const yml = read("action.yml");
  const inputs = [...yml.split(/\noutputs:/)[0].matchAll(/^  ([a-z][a-z-]+):\s*$/gm)].map((m) => m[1]);
  assert.deepEqual([...inputs].sort(), [...INPUT_NAMES].sort());
  assert.match(yml, /using: node24/);
  assert.match(yml, /main: src\/main\.mjs/);
  const outputs = [...yml.split(/\noutputs:/)[1].split(/\nruns:/)[0].matchAll(/^  ([a-z][a-z-]+):\s*$/gm)].map((m) => m[1]);
  const mainSrc = read("src/main.mjs");
  for (const o of outputs) assert.ok(mainSrc.includes(`"${o}"`) || mainSrc.includes(` ${o}:`) || mainSrc.includes(`${o}:`), o);
});

test("README workflow example is 10 lines and matches examples/workflow.yml", () => {
  const wf = read("examples/workflow.yml").trimEnd();
  assert.equal(wf.split("\n").length, 10);
  assert.ok(read("README.md").includes(wf));
  assert.match(wf, /fetch-depth: 2/);
  assert.match(wf, /pull-requests: write/);
});

test("the action has no dependencies and imports only node: built-ins", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(pkg.dependencies, {});
  for (const f of readdirSync(join(ROOT, "src"))) {
    for (const m of read(`src/${f}`).matchAll(/^import .* from "([^"]+)";$/gm)) assert.ok(m[1].startsWith("node:") || m[1].startsWith("./"), `${f}: ${m[1]}`);
  }
  assert.match(read("LICENSE"), /Copyright \(c\) 2026 Shahar Avraham/);
});

test("no host other than safetocall.xyz and the GitHub API appears in the source", () => {
  for (const f of readdirSync(join(ROOT, "src"))) {
    for (const m of read(`src/${f}`).matchAll(/https?:\/\/[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/g)) {
      assert.ok(["https://safetocall.xyz", "https://api.github.com"].includes(m[0]), `${f}: ${m[0]}`);
    }
  }
});
