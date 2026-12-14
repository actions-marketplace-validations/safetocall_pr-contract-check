// SPDX-License-Identifier: MIT
// GitHub Action entry point. Exit code: 0 = no failing verdict, 1 = failing verdict(s), 2 = could not run.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { run, resolveSettings, reportJson } from "./run.mjs";
import { renderReport } from "./render.mjs";
import {
  readInputs, readEvent, pullRequestDiff, readWorkspaceFile, setOutputs, appendSummary, upsertComment,
  annotation, safeLine,
} from "./github.mjs";
import { chainLabel } from "./chains.mjs";

export async function main(env = process.env, { fetchImpl = globalThis.fetch, sleep, stdout = (s) => process.stdout.write(s + "\n") } = {}) {
  const inputs = readInputs(env);
  if (inputs["api-key"]) stdout(`::add-mask::${inputs["api-key"]}`);
  const workspace = env.GITHUB_WORKSPACE || process.cwd();
  const event = readEvent(env);
  const pr = event.pull_request || null;
  if (env.GITHUB_EVENT_NAME === "pull_request_target") {
    stdout(annotation("warning", { title: "SafeToCall", message: "pull_request_target runs with secrets on fork code; the pull_request event is recommended for this check." }));
  }

  let fileConfig = {};
  const configPath = inputs.config || ".github/safetocall.json";
  const cfgText = readWorkspaceFile(workspace, configPath);
  if (cfgText !== null) {
    try {
      fileConfig = JSON.parse(cfgText);
    } catch (e) {
      throw new Error(`config file ${configPath} is not valid JSON: ${String(e.message).slice(0, 100)}`);
    }
  } else if (inputs.config) throw new Error(`config file ${inputs.config} not found in the workspace`);

  const settings = resolveSettings(inputs, fileConfig);
  let diffText;
  let readFile;
  let how;
  if (inputs["diff-file"]) {
    diffText = readFileSync(resolve(workspace, inputs["diff-file"]), "utf8");
    readFile = (p) => readWorkspaceFile(workspace, p);
    how = `diff-file ${inputs["diff-file"]}`;
  } else {
    const base = inputs["base-ref"] || pr?.base?.sha || event.before || "";
    const head = inputs["head-ref"] || pr?.head?.sha || event.after || "";
    const d = pullRequestDiff({ workspace, base, head });
    diffText = d.diff;
    readFile = d.readFile;
    how = d.how;
  }
  stdout(safeLine(`SafeToCall PR contract check: diff from ${how}; mode ${settings.mode}; cap ${settings.cap}`));

  const summary = await run({
    diffText,
    readFile,
    settings,
    fetchImpl,
    sleep,
    answersDir: inputs["answers-dir"] ? resolve(workspace, inputs["answers-dir"]) : undefined,
    log: (m) => stdout(safeLine(m)),
  });
  const markdown = renderReport(summary);
  appendSummary(markdown, env);

  for (const r of summary.results) {
    const level = r.status === "stop" ? "error" : r.status === "caution" || r.status === "not_finished" || r.status === "unusable" ? "warning" : null;
    if (!level) continue;
    const msg = `${r.status.replace("_", " ")} for ${r.address} on ${chainLabel(r.chain)}: ${String(r.answer ? r.reason : r.error ?? r.note ?? "").slice(0, 300)}`;
    stdout(annotation(level, { file: r.file, line: r.line, title: "SafeToCall", message: msg }));
  }
  for (const s of summary.skipped.filter((x) => x.badChecksum)) {
    stdout(annotation("warning", { file: s.file, line: s.line, title: "SafeToCall", message: `${s.address}: wrong EIP-55 checksum (possible typo); not checked` }));
  }

  const reportPath = join(env.RUNNER_TEMP || workspace, "safetocall-pr-contract-check.json");
  writeFileSync(reportPath, JSON.stringify(reportJson(summary), null, 2) + "\n");

  const wantComment = !/^(false|0|no|off)$/i.test(inputs.comment || "true");
  const repo = env.GITHUB_REPOSITORY;
  const token = inputs["github-token"];
  if (wantComment && pr && repo && token) {
    try {
      const done = await upsertComment({
        apiUrl: env.GITHUB_API_URL || "https://api.github.com",
        token,
        repo,
        pr: pr.number,
        body: markdown,
        fetchImpl,
        createIfMissing: summary.results.length > 0 || summary.skipped.some((s) => s.badChecksum),
      });
      stdout(safeLine(`PR comment: ${done.action}`));
    } catch (e) {
      stdout(annotation("warning", { title: "SafeToCall", message: `could not write the PR comment (${String(e.message).slice(0, 120)}); the job summary has the report. Pull requests from forks get a token that cannot write comments.` }));
    }
  }

  setOutputs(
    {
      result: summary.failed ? "fail" : "pass",
      "checked-count": summary.results.filter((r) => r.answer).length,
      "stop-count": summary.counts.stop,
      "caution-count": summary.counts.caution,
      "no-flags-count": summary.counts.no_flags_found,
      "not-finished-count": summary.counts.not_finished,
      "skipped-count": summary.skipped.length,
      "report-json": reportPath,
    },
    env,
  );
  if (summary.failed) stdout(annotation("error", { title: "SafeToCall", message: summary.failReasons.join("; ") }));
  return summary.failed ? 1 : 0;
}

const isEntry = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      process.stdout.write(annotation("error", { title: "SafeToCall", message: `could not run: ${String(e?.message ?? e).slice(0, 300)}` }) + "\n");
      process.exitCode = 2;
    });
}

