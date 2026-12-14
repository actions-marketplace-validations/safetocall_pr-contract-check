// Address extraction and chain inference on diff fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseUnifiedDiff } from "../src/diff.mjs";
import { scanDiff, valueSkipReason, matchesGlob, pathHint } from "../src/scan.mjs";

const fx = (name) => readFileSync(new URL(`./fixtures/diffs/${name}`, import.meta.url), "utf8");
const scan = (diff, config = {}, readFile) => scanDiff(parseUnifiedDiff(diff), { config, readFile });
const byAddr = (items) => Object.fromEntries(items.map((i) => [i.lower, i]));

test("extraction: added / removed / moved / checksummed / lowercase / uppercase / typo / comments / zero / precompiles", () => {
  const r = scan(fx("extraction.diff"));
  const m = byAddr(r.items);
  // moved (also on a removed line)
  assert.equal(m["0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb"].status, "skipped");
  assert.match(m["0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb"].reason, /moved/);
  // checksummed, lowercase, all-caps: sent, chain from the safetocall-chain comment
  const good = r.items.find((i) => i.address === "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
  assert.deepEqual([good.status, good.chain], ["to_check", 8453]);
  assert.deepEqual([m["0xde709f2102306220921060314715629080e2fb77"].status, m["0xde709f2102306220921060314715629080e2fb77"].chain], ["to_check", 8453]);
  assert.deepEqual([m["0x52908400098527886e0f7030069857d2e4169ee7"].status, m["0x52908400098527886e0f7030069857d2e4169ee7"].chain], ["to_check", 42161]);
  assert.equal(good.how, "safetocall-chain comment");
  // wrong EIP-55 checksum: not sent, flagged
  const typo = r.items.find((i) => i.address === "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD");
  assert.equal(typo.status, "skipped");
  assert.equal(typo.badChecksum, true);
  // comments
  assert.equal(m["0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359"].reason, "in a comment");
  assert.equal(m["0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb"].reason, "in a comment");
  // zero, precompiles, 0x...dEaD, native-token placeholder
  assert.equal(m["0x0000000000000000000000000000000000000000"].reason, "zero address");
  assert.match(m["0x0000000000000000000000000000000000000001"].reason, /precompile/);
  assert.match(m["0x0000000000000000000000000000000000000100"].reason, /precompile/);
  assert.match(m["0x000000000000000000000000000000000000dead"].reason, /precompile|reserved/);
  assert.match(m["0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"].reason, /native-token/);
  // a 64-hex hash is not an address
  assert.equal(r.items.some((i) => i.lower.startsWith("0x8f78c5b0")), false);
  // removed only
  assert.deepEqual(r.removedOnly.map((x) => x.lower), ["0x27b1fdb04752bbc536007a920d24acb045561c26"]);
  // node_modules excluded by default; the docs file is documentation
  assert.deepEqual(r.excludedFiles, ["node_modules/pkg/index.js"]);
  assert.equal(m["0x8617e340b3d01fa5f11f306f4090fd50e238070d"].reason, "in a documentation file");
  assert.equal(r.items.filter((i) => i.status === "to_check").length, 3);
});

test("include-comments: true sends addresses found in comments and docs", () => {
  const r = scan(fx("extraction.diff"), { includeComments: true, defaultChain: 1 });
  const m = byAddr(r.items);
  assert.equal(m["0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359"].status, "to_check");
  assert.equal(m["0x8617e340b3d01fa5f11f306f4090fd50e238070d"].status, "to_check");
});

test("check-moved: true sends a moved address", () => {
  const r = scan(fx("extraction.diff"), { checkMoved: true, defaultChain: 8453 });
  assert.equal(byAddr(r.items)["0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb"].status, "to_check");
});

test("chain inference: path, Foundry broadcast id, JSON keys, YAML, .env names, TS objects, TOML, testnets, ambiguity", () => {
  const r = scan(fx("chains.diff"));
  const m = byAddr(r.items);
  const a = (n) => m[`0x${n.toString(16).padStart(40, "0").replace(/^0/, "1")}`];
  const got = (n) => {
    const it = a(n);
    return it.status === "to_check" ? it.chain : `skip:${it.reason}`;
  };
  assert.equal(got(0x01), 8453); // deployments/base/Vault.json
  assert.equal(a(0x01).how, "file path");
  assert.equal(got(0x02), 42161); // broadcast/Deploy.s.sol/42161/run-latest.json
  assert.equal(got(0x03), 10); // {"optimism": {"pool": ...}}
  assert.equal(got(0x04), 137); // {"137": {...}}
  assert.equal(got(0x05), 56); // { "chainId": 56, "pool": ... }
  assert.match(got(0x06), /not supported.*testnet/); // sepolia
  assert.equal(got(0x07), 42161); // YAML networks > arbitrum
  assert.equal(got(0x08), 4663); // YAML robinhood
  assert.equal(got(0x09), 8453); // BASE_ROUTER=
  assert.match(got(0x0a), /no chain hint/); // BASE_URL_SIGNER is not the chain
  assert.match(got(0x0b), /disagree/); // POLYGON_ARBITRUM_BRIDGE
  assert.match(got(0x0c), /not supported.*Avalanche/);
  assert.equal(got(0x0d), 1); // [mainnet.id]
  assert.match(a(0x0d).how, /mainnet/);
  assert.equal(got(0x0e), 8453); // 8453: "0x..."
  assert.equal(got(0x0f), 10); // { address, chainId: 10 } over lines
  assert.match(got(0x10), /no chain hint/); // the next object has no chainId
  assert.match(got(0x11), /no chain hint/); // src/base/Helper.sol: base/ is a code folder
  assert.equal(got(0x12), 56); // TOML [bsc]
});

test("default chain fills in only where no hint exists; hints win over it", () => {
  const r = scan(fx("chains.diff"), { defaultChain: 1 });
  const m = byAddr(r.items);
  assert.equal(m["0x1000000000000000000000000000000000000010"].chain, 1);
  assert.equal(m["0x1000000000000000000000000000000000000010"].how, "default-chain");
  assert.equal(m["0x1000000000000000000000000000000000000009"].chain, 8453);
  assert.equal(m["0x1000000000000000000000000000000000000006"].status, "skipped"); // testnet never defaulted
});

test("config path rules win over names; ignore list; safetocall-ignore; include/exclude globs", () => {
  const diff = [
    "--- /dev/null",
    "+++ b/deploy/arbitrum/base-addresses.json",
    "@@ -0,0 +1,3 @@",
    '+{ "a": "0x2000000000000000000000000000000000000001",',
    '+  "b": "0x2000000000000000000000000000000000000002", "c": "0x2000000000000000000000000000000000000003" }',
    "+",
    "--- /dev/null",
    "+++ b/scripts/x.ts",
    "@@ -0,0 +1,2 @@",
    "+// safetocall-ignore",
    '+const T = "0x2000000000000000000000000000000000000004";',
  ].join("\n");
  const r = scan(diff, { paths: [{ glob: "deploy/arbitrum/**", chain: 42161 }], ignoreAddresses: ["0x2000000000000000000000000000000000000002"] });
  const m = byAddr(r.items);
  assert.equal(m["0x2000000000000000000000000000000000000001"].chain, 42161);
  assert.equal(m["0x2000000000000000000000000000000000000001"].how, "config path rule");
  assert.equal(m["0x2000000000000000000000000000000000000002"].reason, "listed in ignore_addresses");
  assert.equal(m["0x2000000000000000000000000000000000000004"].reason, "marked safetocall-ignore");
  const only = scan(diff, { include: ["scripts/**"], defaultChain: 1 });
  assert.deepEqual(only.excludedFiles, ["deploy/arbitrum/base-addresses.json"]);
  const noDefaults = scan("--- /dev/null\n+++ b/test/a.ts\n@@ -0,0 +1 @@\n+const A = '0x2000000000000000000000000000000000000005';", { defaultExcludes: false, defaultChain: 1 });
  assert.equal(noDefaults.items[0].status, "to_check");
});

test("same address twice on one chain is checked once; on two chains it is two checks", () => {
  const diff = [
    "--- /dev/null",
    "+++ b/.env.example",
    "@@ -0,0 +1,3 @@",
    "+BASE_ROUTER=0x3000000000000000000000000000000000000001",
    "+BASE_ROUTER_V2=0x3000000000000000000000000000000000000001",
    "+ARBITRUM_ROUTER=0x3000000000000000000000000000000000000001",
  ].join("\n");
  const r = scan(diff);
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.items.map((i) => i.chain).sort(), [42161, 8453]);
  assert.deepEqual(r.items.find((i) => i.chain === 8453).alsoAt, [".env.example:2"]);
});

test("lines over 2,000 characters are counted, not read", () => {
  const long = "+x=" + "0x4000000000000000000000000000000000000001,".repeat(60);
  const r = scan(`--- /dev/null\n+++ b/app.min.cjs\n@@ -0,0 +1 @@\n${long}`, { defaultChain: 1 });
  assert.equal(r.items.length, 0);
  assert.equal(r.stats.longLinesSkipped, 1);
});

test("full file text at head is used for comments that start above the hunk", () => {
  const head = "/*\n  notes\n  0x5000000000000000000000000000000000000001\n*/\nconst A = 1;\n";
  const diff = "--- a/a.ts\n+++ b/a.ts\n@@ -2,0 +3,1 @@\n+  0x5000000000000000000000000000000000000001\n";
  const withFile = scan(diff, { defaultChain: 1 }, () => head);
  assert.equal(withFile.items[0].reason, "in a comment");
  const withoutFile = scan(diff, { defaultChain: 1 }, () => null);
  assert.equal(withoutFile.items[0].status, "to_check"); // documented limit: no file text, no block context
});

test("value skip reasons and globs", () => {
  assert.equal(valueSkipReason("0x0000000000000000000000000000000000000000"), "zero address");
  assert.match(valueSkipReason("0x000000000000000000000000000000000000000a"), /precompile/);
  assert.match(valueSkipReason("0x2222222222222222222222222222222222222222"), /placeholder/);
  assert.equal(valueSkipReason("0x4200000000000000000000000000000000000006"), null);
  assert.equal(matchesGlob("a/b/node_modules/c/d.js", "**/node_modules/**"), true);
  assert.equal(matchesGlob("deep/dir/yarn.lock", "*.lock"), true);
  assert.equal(matchesGlob("src/Vault.t.sol", "*.t.sol"), true);
  assert.equal(matchesGlob("deployments/base/x.json", "deployments/base/**"), true);
  assert.equal(matchesGlob("deployments/baseline/x.json", "deployments/base/**"), false);
  assert.deepEqual(pathHint("deployments/arbitrum-one/Vault.json"), { kind: "chain", id: 42161 });
  assert.equal(pathHint("contracts/base/Owned.sol").kind, "none");
});
