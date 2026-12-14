// Checks, retries, caps, exit decisions and the report, with recorded answers (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, resolveSettings } from "../src/run.mjs";
import { renderReport, mdText, code, MARKER } from "../src/render.mjs";
import { classify } from "../src/answer.mjs";
import { makeClient, parseMcpBody, buildRequest, recordedFetch } from "../src/client.mjs";

const NC = ["business logic (this is not an audit)"];
const noSleep = async () => {};
const LIVE = new URL("./fixtures/answers/live_sample_2026-12-14/", import.meta.url);

function answersDir(map) {
  const dir = mkdtempSync(join(tmpdir(), "stc-answers-"));
  for (const [key, rec] of Object.entries(map)) writeFileSync(join(dir, `${key}.json`), JSON.stringify(rec));
  return dir;
}
const envDiff = (lines) => ["--- /dev/null", "+++ b/.env.example", `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join("\n");
const A = (n) => `0x${"6".padEnd(39, "0")}${n.toString(16)}`;
const settingsFor = (over = {}, file = {}) => resolveSettings({ mode: "offline", "default-chain": "8453", ...over }, file);

test("classify: stop, caution, no flags, not finished, unusable (fail closed)", () => {
  assert.equal(classify({ verdict: "stop", not_checked: NC }).status, "stop");
  assert.equal(classify({ verdict: "stop", complete: false }).status, "stop");
  assert.equal(classify({ verdict: "caution", not_checked: NC }).status, "caution");
  assert.equal(classify({ verdict: "no_flags_found", not_checked: NC }).status, "no_flags_found");
  assert.equal(classify({ verdict: "no_flags_found", not_checked: NC, complete: false }).status, "not_finished");
  assert.equal(classify({ verdict: "no_flags_found", not_checked: NC, pending: { retry_after_s: 5 } }).status, "not_finished");
  assert.equal(classify({ verdict: "no_flags_found", not_checked: [] }).status, "unusable");
  assert.equal(classify({ verdict: "no_flags_found" }).status, "unusable");
  assert.equal(classify({ verdict: "Safe", not_checked: NC }).status, "unusable");
  assert.equal(classify(null).status, "unusable");
  assert.equal(classify({ verdict: "no_flags_found", not_checked: NC, token: { checks_passed: false } }).status, "unusable");
});

test("recorded live answers (2026-12-14) read as no_flags_found / caution / stop", async () => {
  const diff = readFileSync(new URL("./fixtures/diffs/smoke_demo.diff", import.meta.url), "utf8");
  const s = await run({ diffText: diff, settings: resolveSettings({ mode: "offline", "api-key": "offline-test" }), answersDir: LIVE.pathname.replace(/^\/([A-Za-z]:)/, "$1"), sleep: noSleep });
  assert.deepEqual(s.results.map((r) => r.status), ["no_flags_found", "caution", "stop"]);
  assert.equal(s.failed, true);
  assert.ok(s.results.every((r) => r.signed && Number.isInteger(r.answer.checked_at_block)));
  assert.ok(s.results.every((r) => r.answer.not_checked.length > 0));
});

test("fail-on: stop fails on stop only; caution passes; fail-on caution fails; never only reports", async () => {
  const dir = answersDir({
    [`8453-${A(1)}`]: { verdict: "caution", reason: "single key", not_checked: NC },
    [`8453-${A(2)}`]: { verdict: "no_flags_found", reason: "none", not_checked: NC },
  });
  const diff = envDiff([`X1=${A(1)}`, `X2=${A(2)}`]);
  const a = await run({ diffText: diff, settings: settingsFor(), answersDir: dir, sleep: noSleep });
  assert.equal(a.failed, false);
  const b = await run({ diffText: diff, settings: settingsFor({ "fail-on": "caution" }), answersDir: dir, sleep: noSleep });
  assert.equal(b.failed, true);
  assert.match(b.failReasons[0], /caution/);
  const stopDir = answersDir({ [`8453-${A(3)}`]: { verdict: "stop", reason: "sell reverts", not_checked: NC } });
  const c = await run({ diffText: envDiff([`X3=${A(3)}`]), settings: settingsFor({ "fail-on": "never" }), answersDir: stopDir, sleep: noSleep });
  assert.equal(c.failed, false);
  assert.equal(c.counts.stop, 1);
  for (const d of [dir, stopDir]) rmSync(d, { recursive: true });
});

test("complete:false is asked again once; still running -> 'not finished', never no_flags_found", async () => {
  const sleeps = [];
  const dir = answersDir({
    [`8453-${A(1)}`]: { responses: [{ status: 200, body: { verdict: "no_flags_found", complete: false, pending: { retry_after_s: 7 }, not_checked: NC } }, { status: 200, body: { verdict: "no_flags_found", reason: "done", complete: true, not_checked: NC } }] },
    [`8453-${A(2)}`]: { responses: [{ status: 200, body: { verdict: "no_flags_found", complete: false, not_checked: NC } }] },
    [`8453-${A(3)}`]: { responses: [{ status: 200, body: { verdict: "stop", reason: "sell reverts", complete: false, not_checked: NC } }] },
  });
  const s = await run({ diffText: envDiff([`X1=${A(1)}`, `X2=${A(2)}`, `X3=${A(3)}`]), settings: settingsFor(), answersDir: dir, sleep: async (ms) => sleeps.push(ms) });
  const [r1, r2, r3] = s.results;
  assert.deepEqual([r1.status, r1.attempts], ["no_flags_found", 2]);
  assert.deepEqual([r2.status, r2.attempts, r2.soFar], ["not_finished", 2, "no_flags_found"]);
  assert.deepEqual([r3.status, r3.attempts], ["stop", 1]); // a stop is not asked again
  assert.deepEqual(sleeps, [7000, 8000]);
  const md = renderReport(s);
  assert.match(md, /not finished: no result yet/);
  assert.doesNotMatch(md.split("\n").find((l) => l.includes(A(2))), /no flags found/);
  rmSync(dir, { recursive: true });
});

test("HTTP 429 waits Retry-After once; 401 stops the run (later addresses 'not checked'); 5xx retried once", async () => {
  const sleeps = [];
  const dir = answersDir({
    [`8453-${A(1)}`]: { responses: [{ status: 429, headers: { "retry-after": "4" }, body: { error: "slow down" } }, { status: 200, body: { verdict: "caution", reason: "x", not_checked: NC } }] },
    [`8453-${A(2)}`]: { responses: [{ status: 503, body: { error: "lookup failed" } }, { status: 503, body: { error: "lookup failed" } }] },
    [`8453-${A(3)}`]: { responses: [{ status: 401, body: { error: "unknown key" } }] },
    [`8453-${A(4)}`]: { verdict: "no_flags_found", not_checked: NC },
  });
  const s = await run({
    diffText: envDiff([`X1=${A(1)}`, `X2=${A(2)}`, `X3=${A(3)}`, `X4=${A(4)}`]),
    settings: settingsFor({ "api-key": "stc_free_test" }),
    answersDir: dir,
    sleep: async (ms) => sleeps.push(ms),
  });
  assert.deepEqual(s.results.map((r) => r.status), ["caution", "error", "error", "error"]);
  assert.match(s.results[1].error, /HTTP 503/);
  assert.match(s.results[2].error, /401/);
  assert.match(s.results[3].error, /not checked: .*401/);
  assert.deepEqual(sleeps, [4000, 3000]);
  assert.equal(s.failed, false);
  const strict = await run({ diffText: envDiff([`X4=${A(4)}`, `X3=${A(3)}`]), settings: settingsFor({ "api-key": "k", "fail-on-unchecked": "true" }), answersDir: dir, sleep: noSleep });
  assert.equal(strict.failed, true);
  rmSync(dir, { recursive: true });
});

test("per-run cap: 12 new addresses -> 10 checked, 2 listed over the cap; keyless cap cannot exceed 10", async () => {
  const map = {};
  const lines = [];
  for (let i = 1; i <= 12; i++) {
    map[`8453-${A(i)}`] = { verdict: "no_flags_found", not_checked: NC };
    lines.push(`X${i}=${A(i)}`);
  }
  const dir = answersDir(map);
  const s = await run({ diffText: envDiff(lines), settings: settingsFor({ "max-addresses": "25" }), answersDir: dir, sleep: noSleep });
  assert.equal(s.cap, 10);
  assert.match(s.capNote, /lowered from 25 to 10/);
  assert.equal(s.results.filter((r) => r.answer).length, 10);
  assert.equal(s.counts.over_cap, 2);
  const withKey = await run({ diffText: envDiff(lines), settings: settingsFor({ "max-addresses": "12", "api-key": "k" }), answersDir: dir, sleep: noSleep });
  assert.equal(withKey.counts.over_cap, 0);
  assert.equal(resolveSettings({ mode: "key", "api-key": "k", "max-addresses": "500" }).cap, 50);
  rmSync(dir, { recursive: true });
});

test("settings: auto picks key or free; bad values are refused with a clear message", () => {
  assert.equal(resolveSettings({}).mode, "free");
  assert.equal(resolveSettings({ "api-key": "stc_free_x" }).mode, "key");
  assert.throws(() => resolveSettings({ mode: "key" }), /needs api-key/);
  assert.throws(() => resolveSettings({ "fail-on": "sometimes" }), /fail-on must be/);
  assert.throws(() => resolveSettings({ "default-chain": "43114" }), /not a chain SafeToCall answers for/);
  assert.equal(resolveSettings({ "default-chain": "base" }).scan.defaultChain, 8453);
  assert.equal(resolveSettings({}, { default_chain: 42161, fail_on: "caution" }).failOn, "caution");
  assert.equal(resolveSettings({ "fail-on": "stop" }, { fail_on: "caution" }).failOn, "stop");
  assert.deepEqual(resolveSettings({ "chain-paths": "deployments/op/** = 10" }).scan.paths[0], { glob: "deployments/op/**", chain: "10" });
});

test("client: request shapes per mode, only safetocall.xyz, the key goes in a header", () => {
  const k = buildRequest("key", 8453, A(1), "stc_free_abc");
  assert.equal(k.url, `https://safetocall.xyz/v1/check?chain_id=8453&address=${A(1)}`);
  assert.equal(k.init.headers.authorization, "Bearer stc_free_abc");
  assert.doesNotMatch(k.url, /stc_free/);
  const f = buildRequest("free", 1, A(1));
  assert.equal(f.url, "https://safetocall.xyz/mcp");
  assert.deepEqual(JSON.parse(f.init.body).params, { name: "check_contract_before_send", arguments: { chain_id: 1, address: A(1) } });
  assert.equal(f.init.headers.authorization, undefined);
  assert.equal(buildRequest("sample", 1, A(1)).url, `https://safetocall.xyz/v1/sample/1/${A(1)}`);
});

test("client: MCP body as JSON or SSE; JSON-RPC error and isError are errors", () => {
  const ans = { verdict: "caution", not_checked: NC };
  const json = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(ans) }] } });
  assert.deepEqual(parseMcpBody(json), ans);
  assert.deepEqual(parseMcpBody(`event: message\ndata: ${json}\n\n`), ans);
  assert.deepEqual(parseMcpBody(JSON.stringify({ result: { structuredContent: ans, content: [] } })), ans);
  assert.throws(() => parseMcpBody(JSON.stringify({ error: { message: "bad" } })), /MCP error/);
  assert.throws(() => parseMcpBody(JSON.stringify({ result: { isError: true, content: [{ type: "text", text: '{"error":"limit"}' }] } })), /refused/);
  assert.throws(() => parseMcpBody("<html>"), /not JSON-RPC/);
});

test("client: the sample route's 403 for a non-demo address (recorded live) is an error, not a verdict", async () => {
  const dir = LIVE.pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const c = makeClient({ mode: "sample", fetchImpl: recordedFetch(dir), sleep: noSleep });
  const r = await c.check(8453, "0x1234567890123456789012345678901234567890");
  assert.equal(r.answer, null);
  assert.match(r.error, /demo addresses and nothing else/);
  assert.equal(r.fatal, false);
});

test("client: refuses any other host, and the offline fetch never leaves the machine", async () => {
  const f = recordedFetch(tmpdir());
  await assert.rejects(() => f("https://example.com/v1/check?chain_id=1&address=0x"), /refused/);
});

test("report: marker, table, wording rules, not_checked, block, signed", async () => {
  const diff = readFileSync(new URL("./fixtures/diffs/smoke_demo.diff", import.meta.url), "utf8");
  const s = await run({ diffText: diff, settings: resolveSettings({ mode: "offline", "api-key": "k" }), answersDir: LIVE.pathname.replace(/^\/([A-Za-z]:)/, "$1"), sleep: noSleep });
  const md = renderReport(s);
  assert.ok(md.startsWith(MARKER));
  assert.match(md, /\| \*\*stop\*\* \| `0x348BB716bc4378560cD269F4A039aba957E24d1B` \| Ethereum \(1\)/);
  assert.match(md, /no flags found in the checks that ran/);
  assert.match(md, /checked at block 70190783/);
  assert.match(md, /signed \(verify: POST/);
  assert.match(md, /business logic \/ economic bugs/);
  // our own words never say "safe" (the service's not_checked text may name a "Safe" multisig: that is its text)
  const verdictCells = md.split("\n").filter((l) => /^\| (\*\*|no |not )/.test(l)).map((l) => l.split(" | ")[0]);
  assert.equal(verdictCells.length, 3);
  for (const c of verdictCells) assert.doesNotMatch(c, /safe/i);
  const ownText = md.replace(/^- .*$/gm, "").replace(/^\|.*$/gm, "");
  assert.doesNotMatch(ownText, /\bsafe\b/i);
  // rows sorted: stop first
  const firstRow = md.split("\n").find((l) => l.startsWith("| **") || l.startsWith("| no flags"));
  assert.match(firstRow, /stop/);
});

test("report: untrusted text cannot add links, images, HTML, mentions or break the table", () => {
  const evil = '| @octocat ![x](https://t.invalid/p.png) <img src=x> [l](javascript:alert(1)) `code` #12 ::set-output';
  const t = mdText(evil);
  assert.doesNotMatch(t, /<img/);
  assert.doesNotMatch(t, /(^|[^\\])\|/);
  assert.doesNotMatch(t, /(^|[^\\])\[/);
  assert.doesNotMatch(t, /@octocat/);
  assert.doesNotMatch(t, /https:\/\//);
  assert.doesNotMatch(t, /(^|[^\\])`/);
  assert.equal(code("a`b|c"), "`a'b\\|c`");
  assert.ok(mdText("x".repeat(500), 100).length <= 100);
});

test("report: empty pull request and the comment size limit", async () => {
  const none = await run({ diffText: "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n", settings: settingsFor(), answersDir: tmpdir(), sleep: noSleep });
  assert.match(renderReport(none), /No new contract addresses to check/);
  const map = {};
  const lines = [];
  for (let i = 1; i <= 10; i++) {
    map[`8453-${A(i)}`] = { verdict: "caution", reason: "r".repeat(5000), not_checked: Array.from({ length: 40 }, (_, j) => `item ${j} ` + "n".repeat(400)) };
    lines.push(`X${i}=${A(i)}`);
  }
  const dir = answersDir(map);
  const big = await run({ diffText: envDiff(lines), settings: settingsFor(), answersDir: dir, sleep: noSleep });
  const md = renderReport(big);
  assert.ok(md.length <= 61000);
  assert.match(md, /and 28 more/);
  rmSync(dir, { recursive: true });
});
