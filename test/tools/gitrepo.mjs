// SPDX-License-Identifier: MIT
// Builds a throw-away git repo in the OS temp folder: main = examples/example-repo-base,
// branch pr = examples/example-repo, and (optionally) a merge commit like GitHub's refs/pull/N/merge.
// Used by the tests and by `node test/tools/gitrepo.mjs` to refresh examples/example-repo.pr.diff.

import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

function replaceTree(dir, from) {
  for (const name of readdirSync(dir)) if (name !== ".git") rmSync(join(dir, name), { recursive: true, force: true });
  cpSync(from, dir, { recursive: true });
}

export function makeExampleRepo({ merge = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "stc-pr-check-"));
  git(dir, "init", "-q", "-b", "main");
  replaceTree(dir, join(ROOT, "examples", "example-repo-base"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const base = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "checkout", "-q", "-b", "pr");
  replaceTree(dir, join(ROOT, "examples", "example-repo"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "pull request");
  const head = git(dir, "rev-parse", "HEAD").trim();
  let mergeSha = null;
  if (merge) {
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-ff", "pr", "-m", "Merge pull request");
    mergeSha = git(dir, "rev-parse", "HEAD").trim();
  }
  return { dir, base, head, merge: mergeSha, git: (...a) => git(dir, ...a), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = makeExampleRepo({ merge: false });
  const diff = r.git("diff", "--no-color", "--unified=3", "-M", `${r.base}...${r.head}`, "--");
  writeFileSync(join(ROOT, "examples", "example-repo.pr.diff"), diff);
  r.cleanup();
  process.stdout.write(`wrote examples/example-repo.pr.diff (${diff.length} bytes)\n`);
}
