// SPDX-License-Identifier: MIT
// GitHub Actions plumbing: inputs, outputs, job summary, annotations, the pull request diff and
// the single PR comment. The GitHub API is used for that comment and nothing else.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve, relative, isAbsolute } from "node:path";
import { MARKER } from "./render.mjs";

export const INPUT_NAMES = [
  "api-key", "mode", "max-addresses", "fail-on", "fail-on-unchecked", "fail-on-bad-checksum", "default-chain",
  "chain-paths", "config", "include-paths", "exclude-paths", "default-excludes", "include-comments", "check-moved",
  "ignore-addresses", "comment", "github-token", "diff-file", "base-ref", "head-ref", "answers-dir", "timeout-seconds",
];

/** Action inputs from INPUT_* variables (GitHub keeps hyphens and upper-cases the name). */
export function readInputs(env = process.env) {
  const out = {};
  for (const name of INPUT_NAMES) {
    const v = env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`];
    out[name] = v === undefined ? "" : String(v).trim();
  }
  return out;
}

/** Escaping for workflow command data and properties (so untrusted text cannot start a new command). */
export const escapeData = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
export const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

export function annotation(level, { file, line, title, message }) {
  const props = [];
  if (file) props.push(`file=${escapeProperty(file)}`);
  if (line) props.push(`line=${Number(line)}`);
  if (title) props.push(`title=${escapeProperty(title)}`);
  return `::${level} ${props.join(",")}::${escapeData(message)}`;
}

/** A log line that cannot be read as a workflow command. */
export const safeLine = (s) => String(s).replace(/::/g, ": :").replace(/[\r\n]+/g, " ");

export function setOutputs(outputs, env = process.env) {
  if (!env.GITHUB_OUTPUT) return;
  let text = "";
  for (const [k, v] of Object.entries(outputs)) {
    const delim = `stc_${randomBytes(8).toString("hex")}`;
    text += `${k}<<${delim}\n${String(v)}\n${delim}\n`;
  }
  appendFileSync(env.GITHUB_OUTPUT, text);
}

export function appendSummary(markdown, env = process.env) {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, markdown + "\n");
}

function git(args, cwd) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}
const hasCommit = (sha, cwd) => {
  try {
    git(["cat-file", "-e", `${sha}^{commit}`], cwd);
    return true;
  } catch {
    return false;
  }
};

const DIFF_ARGS = ["diff", "--no-color", "--no-ext-diff", "--unified=3", "-M"];

/**
 * The pull request diff and a reader for file text at the PR head.
 * 1) base...head when both commits are in the clone (fetch-depth: 0),
 * 2) HEAD^1..HEAD when HEAD is the PR merge commit and its parents are in the clone (fetch-depth: 2),
 * 3) otherwise an error that says what to change.
 */
export function pullRequestDiff({ workspace, base, head }) {
  if (base && head && hasCommit(base, workspace) && hasCommit(head, workspace)) {
    try {
      const diff = git([...DIFF_ARGS, `${base}...${head}`, "--"], workspace);
      return { diff, how: `git diff ${base.slice(0, 7)}...${head.slice(0, 7)}`, readFile: (p) => showFile(workspace, head, p) };
    } catch {
      /* no merge base in a shallow clone: try the merge commit */
    }
  }
  let parents = [];
  try {
    parents = git(["rev-list", "--parents", "-n", "1", "HEAD"], workspace).trim().split(/\s+/).slice(1);
  } catch {
    parents = [];
  }
  if (parents.length === 2 && hasCommit(parents[0], workspace)) {
    const diff = git([...DIFF_ARGS, "HEAD^1", "HEAD", "--"], workspace);
    return { diff, how: "git diff HEAD^1 HEAD (pull request merge commit)", readFile: (p) => readWorkspaceFile(workspace, p) };
  }
  throw new Error(
    "could not compute the pull request diff: use actions/checkout with fetch-depth: 2 (or 0), or pass diff-file",
  );
}

function showFile(workspace, rev, path) {
  try {
    return git(["show", `${rev}:${path}`], workspace);
  } catch {
    return null;
  }
}

/** Reads a file inside the workspace (never outside it), or null. */
export function readWorkspaceFile(workspace, path) {
  const full = resolve(workspace, path);
  const rel = relative(resolve(workspace), full);
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  try {
    const buf = readFileSync(full);
    if (buf.length > 5 * 1024 * 1024) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

export function readEvent(env = process.env) {
  const p = env.GITHUB_EVENT_PATH;
  if (!p || !existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return {};
  }
}

/** Creates or updates the one comment this action owns on the pull request. */
export async function upsertComment({ apiUrl = "https://api.github.com", token, repo, pr, body, fetchImpl = globalThis.fetch, createIfMissing = true }) {
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "safetocall-pr-contract-check/0.2.0",
    "content-type": "application/json",
  };
  let existing = null;
  for (let page = 1; page <= 10 && !existing; page++) {
    const res = await fetchImpl(`${apiUrl}/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(`listing comments failed: HTTP ${res.status}`);
    const list = await res.json();
    existing = list.find((c) => typeof c.body === "string" && c.body.startsWith(MARKER) && c.user && c.user.type === "Bot") ?? null;
    if (list.length < 100) break;
  }
  if (existing) {
    const res = await fetchImpl(`${apiUrl}/repos/${repo}/issues/comments/${existing.id}`, { method: "PATCH", headers, body: JSON.stringify({ body }) });
    if (!res.ok) throw new Error(`updating the comment failed: HTTP ${res.status}`);
    return { action: "updated", id: existing.id };
  }
  if (!createIfMissing) return { action: "none" };
  const res = await fetchImpl(`${apiUrl}/repos/${repo}/issues/${pr}/comments`, { method: "POST", headers, body: JSON.stringify({ body }) });
  if (!res.ok) throw new Error(`creating the comment failed: HTTP ${res.status}`);
  const made = await res.json();
  return { action: "created", id: made.id };
}

export { join };
