#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Local runner: node src/cli.mjs --diff pr.diff [--repo dir] [--mode offline|sample|free|key] [--answers dir]
// The API key, when used, comes from the SAFETOCALL_API_KEY environment variable, never from a flag.
// Exit code: 0 = no failing verdict, 1 = failing verdict(s), 2 = could not run.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { run, resolveSettings, reportJson } from "./run.mjs";
import { renderReport } from "./render.mjs";
import { readWorkspaceFile } from "./github.mjs";

const FLAGS = {
  "--diff": "diff", "--repo": "repo", "--mode": "mode", "--answers": "answers", "--record": "record",
  "--default-chain": "default-chain", "--config": "config", "--max-addresses": "max-addresses", "--fail-on": "fail-on",
  "--fail-on-unchecked": "fail-on-unchecked", "--include-comments": "include-comments", "--json": "json", "--markdown": "markdown",
};

export async function cli(argv, env = process.env, { fetchImpl, sleep, print = (s) => process.stdout.write(s + "\n") } = {}) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const k = FLAGS[argv[i]];
    if (!k) throw new Error(`unknown flag ${argv[i]}`);
    a[k] = argv[++i];
  }
  if (!a.diff) throw new Error("--diff <file> is required");
  const repo = a.repo ? resolve(a.repo) : null;
  let fileConfig = {};
  const cfgPath = a.config ?? (repo ? ".github/safetocall.json" : null);
  if (cfgPath) {
    const t = repo ? readWorkspaceFile(repo, cfgPath) : readFileSync(cfgPath, "utf8");
    if (t !== null) fileConfig = JSON.parse(t);
  }
  const inputs = { ...a, "api-key": env.SAFETOCALL_API_KEY ?? "" };
  if (a.mode === "offline" && !a.answers) throw new Error("--mode offline needs --answers <dir>");
  const settings = resolveSettings(inputs, fileConfig);
  const summary = await run({
    diffText: readFileSync(a.diff, "utf8"),
    readFile: repo ? (p) => readWorkspaceFile(repo, p) : () => null,
    settings,
    fetchImpl,
    sleep,
    answersDir: a.answers ? resolve(a.answers) : undefined,
    recordDir: a.record ? resolve(a.record) : null,
    log: (m) => print(`# ${m}`),
  });
  const md = renderReport(summary);
  if (a.markdown) writeFileSync(a.markdown, md + "\n");
  if (a.json) writeFileSync(a.json, JSON.stringify(reportJson(summary), null, 2) + "\n");
  print(md);
  return { code: summary.failed ? 1 : 0, summary };
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2))
    .then(({ code }) => {
      process.exitCode = code;
    })
    .catch((e) => {
      process.stderr.write(`error: ${e.message}\n`);
      process.exitCode = 2;
    });
}
