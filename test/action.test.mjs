// The GitHub Action entry (main), the git diff paths, the CLI exit codes and the example repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { main } from "../src/main.mjs";
import { pullRequestDiff, annotation, escapeData, escapeProperty, safeLine, readInputs, upsertComment } from "../src/github.mjs";
import { parseUnifiedDiff } from "../src/diff.mjs";
import { MARKER } from "../src/render.mjs";
import { makeExampleRepo } from "./tools/gitrepo.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EX = join(ROOT, "examples");
const noSleep = async () => {};

/** A fake GitHub API that records calls. `existing` = comments already on the PR. */
function fakeGitHub({ existing = [], postStatus = 201 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ method: init.method || "GET", path: u.pathname, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.authorization });
    if (u.origin !== "https://api.github.test") throw new Error(`unexpected host ${u.origin}`);
    if ((init.method || "GET") === "GET") return new Response(JSON.stringify(existing), { status: 200 });
    if (init.method === "POST") return new Response(JSON.stringify({ id: 99 }), { status: postStatus });
    if (init.method === "PATCH") return new Response(JSON.stringify({ id: existing[0]?.id }), { status: 200 });
    return new Response("{}", { status: 404 });
  };
  return { calls, fetchImpl };
}

function actionEnv(extra = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "stc-action-"));
  const event = join(tmp, "event.json");
  writeFileSync(event, JSON.stringify({ pull_request: { number: 7, base: { sha: "" }, head: { sha: "" } } }));
  writeFileSync(join(tmp, "out.txt"), "");
  writeFileSync(join(tmp, "summary.md"), "");
  return {
    tmp,
    env: {
      GITHUB_WORKSPACE: join(EX, "example-repo"),
      GITHUB_EVENT_PATH: event,
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_OUTPUT: join(tmp, "out.txt"),
      GITHUB_STEP_SUMMARY: join(tmp, "summary.md"),
      RUNNER_TEMP: tmp,
      GITHUB_REPOSITORY: "example-owner/example-repo",
      GITHUB_API_URL: "https://api.github.test",
      "INPUT_GITHUB-TOKEN": "ghs_test_token",
      INPUT_MODE: "offline",
      "INPUT_ANSWERS-DIR": join(EX, "example-answers"),
      "INPUT_DIFF-FILE": join(EX, "example-repo.pr.diff"),
      ...extra,
    },
  };
}

const outputsOf = (file) => {
  const out = {};
  const t = readFileSync(file, "utf8");
  for (const m of t.matchAll(/^([\w-]+)<<(stc_[0-9a-f]+)\n([\s\S]*?)\n\2$/gm)) out[m[1]] = m[3];
  return out;
};

test("main: example repo, offline answers -> exit 1 on the stop, outputs, summary, annotations, one comment created", async () => {
  const { tmp, env } = actionEnv();
  const gh = fakeGitHub();
  const lines = [];
  const code = await main(env, { fetchImpl: gh.fetchImpl, sleep: noSleep, stdout: (s) => lines.push(s) });
  assert.equal(code, 1);
  const o = outputsOf(env.GITHUB_OUTPUT);
  assert.equal(o.result, "fail");
  assert.equal(o["stop-count"], "1");
  assert.equal(o["caution-count"], "2");
  assert.equal(o["no-flags-count"], "1");
  assert.equal(o["not-finished-count"], "1");
  assert.ok(existsSync(o["report-json"]));
  const report = JSON.parse(readFileSync(o["report-json"], "utf8"));
  assert.equal(report.schema, "safetocall-pr-contract-check/v0.1");
  assert.equal(report.results.length, 6);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
  assert.ok(summary.startsWith(MARKER));
  assert.ok(lines.some((l) => l.startsWith("::error file=config/addresses.json,line=8,title=SafeToCall::stop for 0x348BB716")));
  assert.ok(lines.some((l) => l.startsWith("::warning file=scripts/deploy.ts,line=10,") && l.includes("EIP-55")));
  assert.deepEqual(gh.calls.map((c) => `${c.method} ${c.path}`), ["GET /repos/example-owner/example-repo/issues/7/comments", "POST /repos/example-owner/example-repo/issues/7/comments"]);
  assert.equal(gh.calls[1].auth, "Bearer ghs_test_token");
  assert.ok(gh.calls[1].body.body.startsWith(MARKER));
  rmSync(tmp, { recursive: true });
});

test("main: second run updates the same comment (no second comment)", async () => {
  const { tmp, env } = actionEnv();
  const gh = fakeGitHub({ existing: [{ id: 41, body: "hello", user: { type: "User" } }, { id: 42, body: `${MARKER}\nold`, user: { type: "Bot" } }] });
  await main(env, { fetchImpl: gh.fetchImpl, sleep: noSleep, stdout: () => {} });
  assert.deepEqual(gh.calls.map((c) => c.method), ["GET", "PATCH"]);
  assert.equal(gh.calls[1].path, "/repos/example-owner/example-repo/issues/comments/42");
  rmSync(tmp, { recursive: true });
});

test("main: fork PR token cannot comment -> warning, job summary kept, exit code unchanged; comment: false makes no API call", async () => {
  const { tmp, env } = actionEnv();
  const gh = fakeGitHub({ postStatus: 403 });
  const lines = [];
  const code = await main(env, { fetchImpl: gh.fetchImpl, sleep: noSleep, stdout: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.ok(lines.some((l) => l.startsWith("::warning") && l.includes("could not write the PR comment")));
  const off = actionEnv({ INPUT_COMMENT: "false" });
  const gh2 = fakeGitHub();
  await main(off.env, { fetchImpl: gh2.fetchImpl, sleep: noSleep, stdout: () => {} });
  assert.equal(gh2.calls.length, 0);
  rmSync(tmp, { recursive: true });
  rmSync(off.tmp, { recursive: true });
});

test("main: fail-on never -> exit 0; API key is masked in the log; bad config -> throws (exit 2 at the entry point)", async () => {
  const { tmp, env } = actionEnv({ "INPUT_FAIL-ON": "never", "INPUT_API-KEY": "stc_free_SECRETVALUE", INPUT_COMMENT: "false" });
  const lines = [];
  const code = await main(env, { sleep: noSleep, stdout: (s) => lines.push(s) });
  assert.equal(code, 0);
  assert.equal(lines[0], "::add-mask::stc_free_SECRETVALUE");
  assert.ok(lines.slice(1).every((l) => !l.includes("SECRETVALUE")));
  const bad = actionEnv({ "INPUT_FAIL-ON": "maybe" });
  await assert.rejects(() => main(bad.env, { sleep: noSleep, stdout: () => {} }), /fail-on must be/);
  rmSync(tmp, { recursive: true });
  rmSync(bad.tmp, { recursive: true });
});

test("workflow-command safety: untrusted text cannot start a new command", () => {
  assert.equal(escapeData("a%b\r\n::set-env"), "a%25b%0D%0A::set-env");
  assert.equal(escapeProperty("x:y,z"), "x%3Ay%2Cz");
  const a = annotation("error", { file: "evil,line=1::x.json", line: 3, title: "t", message: "m\n::add-mask::x" });
  assert.equal(a.split("\n").length, 1);
  assert.ok(a.startsWith("::error file=evil%2Cline=1%3A%3Ax.json,line=3,title=t::"));
  assert.equal(safeLine("::stop-commands::x\nnext"), ": :stop-commands: :x next");
  assert.equal(readInputs({ "INPUT_MAX-ADDRESSES": " 5 " })["max-addresses"], "5");
});

test("git: base...head with full history, HEAD^1..HEAD on the merge commit (fetch-depth: 2), clear error on a depth-1 clone", async (t) => {
  const repo = makeExampleRepo({ merge: true });
  t.after(() => repo.cleanup());
  const a = pullRequestDiff({ workspace: repo.dir, base: repo.base, head: repo.head });
  assert.match(a.how, /\.\.\./);
  const b = pullRequestDiff({ workspace: repo.dir, base: "", head: "" });
  assert.match(b.how, /HEAD\^1 HEAD/);
  const added = (d) => parseUnifiedDiff(d).flatMap((f) => f.added.map((x) => `${f.path}:${x.line}:${x.text}`)).sort();
  assert.deepEqual(added(a.diff), added(b.diff));
  assert.equal(a.readFile("config/addresses.json"), readFileSync(join(EX, "example-repo", "config", "addresses.json"), "utf8"));
  // depth-1 clone of the merge commit: no parents in the clone
  const shallow = mkdtempSync(join(tmpdir(), "stc-shallow-"));
  t.after(() => rmSync(shallow, { recursive: true, force: true }));
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${repo.dir.replace(/\\/g, "/")}`, shallow], { stdio: "ignore" });
  assert.throws(() => pullRequestDiff({ workspace: shallow, base: repo.base, head: repo.head }), /fetch-depth: 2/);
});

test("main with real git (no diff-file): the PR merge commit workspace gives the same result as the diff file", async (t) => {
  const repo = makeExampleRepo({ merge: true });
  t.after(() => repo.cleanup());
  const { tmp, env } = actionEnv({ GITHUB_WORKSPACE: repo.dir, "INPUT_DIFF-FILE": "", INPUT_COMMENT: "false" });
  t.after(() => rmSync(tmp, { recursive: true }));
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: repo.base }, head: { sha: repo.head } } }));
  const lines = [];
  const code = await main(env, { sleep: noSleep, stdout: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.ok(lines[0].includes(`git diff ${repo.base.slice(0, 7)}...${repo.head.slice(0, 7)}`));
  const o = outputsOf(env.GITHUB_OUTPUT);
  assert.equal(o["stop-count"], "1");
  assert.equal(o["skipped-count"], "7");
});

test("CLI: exit 1 on a stop, 0 with --fail-on never, 2 on a bad flag; the API key never comes from a flag", () => {
  const cli = join(ROOT, "src", "cli.mjs");
  const args = ["--diff", join(EX, "example-repo.pr.diff"), "--repo", join(EX, "example-repo"), "--mode", "offline", "--answers", join(EX, "example-answers")];
  const env = { ...process.env, SAFETOCALL_API_KEY: "" };
  const r1 = spawnSync(process.execPath, [cli, ...args, "--fail-on", "caution"], { encoding: "utf8", env });
  assert.equal(r1.status, 1, r1.stderr);
  const r0 = spawnSync(process.execPath, [cli, ...args, "--fail-on", "never"], { encoding: "utf8", env });
  assert.equal(r0.status, 0, r0.stderr);
  const r2 = spawnSync(process.execPath, [cli, ...args, "--api-key", "x"], { encoding: "utf8", env });
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /unknown flag --api-key/);
});

test("example repo: every case lands where the README says", async () => {
  const { tmp, env } = actionEnv({ INPUT_COMMENT: "false" });
  await main(env, { sleep: noSleep, stdout: () => {} });
  const report = JSON.parse(readFileSync(join(tmp, "safetocall-pr-contract-check.json"), "utf8"));
  const st = Object.fromEntries(report.results.map((r) => [r.address, `${r.status}@${r.chain}`]));
  assert.deepEqual(st, {
    "0x2626664c2603336E57B271c5C0b26F421741e481": "no_flags_found@8453",
    "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913": "caution@8453",
    "0x348BB716bc4378560cD269F4A039aba957E24d1B": "stop@1",
    "0x52908400098527886E0F7030069857D2E4169EE7": "unusable@8453",
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed": "not_finished@8453",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359": "caution@42161",
  });
  const why = Object.fromEntries(report.skipped.map((s) => [s.address, s.reason]));
  assert.equal(why["0x0000000000000000000000000000000000000000"], "zero address");
  assert.match(why["0x1111111111111111111111111111111111111111"], /placeholder/);
  assert.match(why["0x4200000000000000000000000000000000000006"], /moved/);
  assert.match(why["0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB"], /moved/);
  assert.match(why["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD"], /checksum/);
  assert.match(why["0x0000000000000000000000000000000000000001"], /precompile/);
  assert.match(why["0xde709f2102306220921060314715629080e2fb77"], /documentation/);
  assert.deepEqual(report.excluded_files, ["test/Vault.t.sol"]);
  assert.equal(report.removed_only.length, 1);
  rmSync(tmp, { recursive: true });
});

test("upsertComment: pages through comments and ignores comments by people that carry the marker", async () => {
  const pages = [Array.from({ length: 100 }, (_, i) => ({ id: i, body: `${MARKER} quoted by a person`, user: { type: "User" } })), [{ id: 500, body: `${MARKER}\nx`, user: { type: "Bot" } }]];
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method || "GET"} ${new URL(url).search || new URL(url).pathname}`);
    if (!init.method) return new Response(JSON.stringify(pages[Number(new URL(url).searchParams.get("page")) - 1] ?? []), { status: 200 });
    return new Response("{}", { status: 200 });
  };
  const r = await upsertComment({ apiUrl: "https://api.github.test", token: "t", repo: "o/r", pr: 1, body: "b", fetchImpl });
  assert.deepEqual(r, { action: "updated", id: 500 });
  assert.equal(calls.length, 3);
});
