// Unit tests: keccak / EIP-55, diff reader, comment detection, JSON positions, chain names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, toChecksumAddress, checksumStatus } from "../src/keccak.mjs";
import { parseUnifiedDiff } from "../src/diff.mjs";
import { commentMap, familyOf, inRanges, lineCommentAt } from "../src/comments.mjs";
import { jsonAddressSites } from "../src/jsonpos.mjs";
import { hintsFromName, resolveHints, chainIdPatterns, knownChainId, tokens } from "../src/chains.mjs";

const enc = (s) => new TextEncoder().encode(s);

test("keccak256 known vectors (empty, abc, multi-block)", () => {
  assert.equal(keccak256(enc("")), "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  assert.equal(keccak256(enc("abc")), "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
  // 300 bytes crosses the 136-byte rate twice (checked against pycryptodome)
  assert.equal(keccak256(enc("a".repeat(300))), "5b7e0e47a96f32a88b4f14ca177982790807c40e1a105742ba0fc1babe1ef826");
});

test("EIP-55 test vectors from the EIP", () => {
  for (const a of [
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  ]) {
    assert.equal(toChecksumAddress(a.toLowerCase()), a);
    assert.equal(checksumStatus(a), "valid");
  }
  assert.equal(checksumStatus("0x52908400098527886E0F7030069857D2E4169EE7"), "upper");
  assert.equal(checksumStatus("0xde709f2102306220921060314715629080e2fb77"), "lower");
  assert.equal(checksumStatus("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD"), "invalid");
});

test("diff reader: added, removed, new, deleted, renamed, binary", () => {
  const d = [
    "diff --git a/a.json b/a.json",
    "index 1..2 100644",
    "--- a/a.json",
    "+++ b/a.json",
    "@@ -1,3 +1,3 @@",
    " {",
    '-  "x": "0x1"',
    '+  "x": "0x2"',
    " }",
    "diff --git a/old.txt b/new.txt",
    "similarity index 100%",
    "rename from old.txt",
    "rename to new.txt",
    "diff --git a/img.png b/img.png",
    "Binary files a/img.png and b/img.png differ",
    "diff --git a/gone.ts b/gone.ts",
    "deleted file mode 100644",
    "--- a/gone.ts",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-x",
    "diff --git a/fresh.ts b/fresh.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/fresh.ts",
    "@@ -0,0 +1,2 @@",
    "+line1",
    "+line2",
    "\\ No newline at end of file",
  ].join("\n");
  const f = parseUnifiedDiff(d);
  assert.equal(f.length, 5);
  assert.deepEqual(f[0].added, [{ line: 2, text: '  "x": "0x2"' }]);
  assert.deepEqual(f[0].removed, [{ line: 2, text: '  "x": "0x1"' }]);
  assert.equal(f[1].status, "renamed");
  assert.equal(f[1].path, "new.txt");
  assert.equal(f[1].added.length, 0);
  assert.equal(f[2].binary, true);
  assert.equal(f[3].status, "deleted");
  assert.equal(f[4].status, "added");
  assert.deepEqual(f[4].added.map((a) => a.line), [1, 2]);
});

test("diff reader: a removed SQL comment '--- x' inside a hunk is a removed line, not a header", () => {
  const d = ["--- a/q.sql", "+++ b/q.sql", "@@ -1,2 +1,1 @@", "--- note", " select 1;", ""].join("\n");
  const f = parseUnifiedDiff(d);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].removed, [{ line: 1, text: "-- note" }]);
});

test("diff reader: quoted paths with spaces and octal escapes", () => {
  const d = ['diff --git "a/dir x/f\\303\\266.json" "b/dir x/f\\303\\266.json"', '--- "a/dir x/f\\303\\266.json"', '+++ "b/dir x/f\\303\\266.json"', "@@ -0,0 +1 @@", "+{}"].join("\n");
  const f = parseUnifiedDiff(d);
  assert.equal(f[0].path, "dir x/fö.json");
});

test("comment families by file name", () => {
  assert.equal(familyOf("src/a.ts"), "c");
  assert.equal(familyOf("contracts/A.sol"), "c");
  assert.equal(familyOf("x.py"), "hash");
  assert.equal(familyOf(".env.example"), "hash_space");
  assert.equal(familyOf("config/prod.env"), "hash_space");
  assert.equal(familyOf("a.yaml"), "hash_space");
  assert.equal(familyOf("README.md"), "docs");
  assert.equal(familyOf("a.json"), "json");
  assert.equal(familyOf("index.html"), "markup");
});

test("comment map: //, /* */ over lines, strings with // are not comments, #, <!-- -->", () => {
  const ts = 'const u = "https://x/0xab"; // c\n/* a\n b 0x\n*/ const y = 1;';
  const m = commentMap(ts, "c");
  assert.equal(inRanges(m[1], ts.indexOf("https")), false);
  assert.equal(inRanges(m[1], ts.indexOf("// c")), true);
  assert.equal(inRanges(m[3], 2), true);
  assert.equal(inRanges(m[4], 0), true);
  assert.equal(inRanges(m[4], 4), false);
  const py = 'A = "x # not"  # yes\n"""doc # in string"""';
  const p = commentMap(py, "hash");
  assert.equal(inRanges(p[1], py.indexOf("# not")), false);
  assert.equal(inRanges(p[1], py.indexOf("# yes")), true);
  assert.equal(inRanges(commentMap(py, "hash")[2], 8), false);
  const env = "URL=http://a#frag\nX=1 # note";
  const e = commentMap(env, "hash_space");
  assert.equal(inRanges(e[1], env.indexOf("#frag")), false);
  assert.equal(inRanges(e[2], 4), true);
  assert.equal(inRanges(commentMap("<p>a</p><!-- b -->", "markup")[1], 10), true);
  assert.equal(lineCommentAt(" * 0xabc", 3, "c"), true);
  assert.equal(lineCommentAt("anything", 0, "docs"), true);
});

test("JSON positions: key paths, lines and chain keys next to the address", () => {
  const text = '{\n  "base": {\n    "router": "0x2626664c2603336E57B271c5C0b26F421741e481"\n  },\n  "list": [\n    { "chainId": 42161, "a": "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359" }\n  ]\n}';
  const sites = jsonAddressSites(text);
  assert.equal(sites.length, 2);
  assert.deepEqual(sites[0].path, ["base", "router"]);
  assert.equal(sites[0].line, 3);
  assert.deepEqual(sites[1].chainKeys, [{ key: "chainId", value: 42161 }]);
  assert.equal(jsonAddressSites("{ // not json\n}"), null);
});

test("chain names: tokens, compounds, the word 'base', testnets, other chains", () => {
  assert.deepEqual(tokens("BASE_ROUTER"), ["base", "router"]);
  assert.deepEqual(tokens("arbitrumOneVault"), ["arbitrumone", "vault"]);
  const r = (t) => resolveHints(hintsFromName(t));
  assert.deepEqual(r("BASE_ROUTER"), { kind: "chain", id: 8453 });
  assert.equal(r("BASE_URL").kind, "none");
  assert.equal(r("baseToken").kind, "none");
  assert.equal(r("database").kind, "none");
  assert.deepEqual(r("base-mainnet"), { kind: "chain", id: 8453 });
  assert.deepEqual(r("op-mainnet"), { kind: "chain", id: 10 });
  assert.deepEqual(r("eth_mainnet"), { kind: "chain", id: 1 });
  assert.deepEqual(r("mainnet"), { kind: "chain", id: 1, weak: true });
  assert.equal(r("base-sepolia").kind, "not_supported");
  assert.equal(r("AVALANCHE_ROUTER").kind, "not_supported");
  assert.deepEqual(r("BASE_ARBITRUM_BRIDGE"), { kind: "ambiguous", ids: [8453, 42161] });
  assert.deepEqual(r("ROBINHOOD_CHAIN_POOL"), { kind: "chain", id: 4663 });
  assert.equal(r("weth_usdc_pool").kind, "none");
});

test("chain ids: known supported, known unsupported, unknown", () => {
  assert.deepEqual(knownChainId("8453"), { id: 8453, supported: true });
  assert.equal(knownChainId(11155111).supported, false);
  assert.equal(knownChainId("12345"), null);
  assert.deepEqual(chainIdPatterns("{ chainId: 8453, x }").map((x) => x.id), [8453]);
  assert.deepEqual(chainIdPatterns('"chain_id": "137"').map((x) => x.id), [137]);
  assert.deepEqual(chainIdPatterns("CHAIN_ID=10").map((x) => x.id), [10]);
  assert.deepEqual(chainIdPatterns('network: "arbitrum"').map((x) => x.id), [42161]);
  assert.equal(chainIdPatterns("chainId: 11155111")[0].supported, false);
});
