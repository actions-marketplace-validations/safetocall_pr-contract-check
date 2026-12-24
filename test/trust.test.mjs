// Live modes use an answer when it is signed for this chain and address and at most 10 minutes old.
import { test } from "node:test";
import assert from "node:assert/strict";
import { run, resolveSettings } from "../src/run.mjs";
import { TEST_SIGNER, signAnswer } from "./tools/sign.mjs";

const A = "0x2626664c2603336E57B271c5C0b26F421741e481";
const OTHER = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const diffText = `diff --git a/config/a.json b/config/a.json\n--- a/config/a.json\n+++ b/config/a.json\n@@ -1 +1 @@\n-{}\n+{"router": "${A}"}\n`;
const answer = (verdict) => ({ verdict, reason: "r", not_checked: ["x"], complete: true, score: 7 });
const sign = (a, over = {}) => signAnswer({ ...a, query: { chain_id: over.chain ?? 8453, address: over.address ?? A } }, { signedAt: over.at, schema: over.schema });

async function go(mode, body, over = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const fetchImpl = async () => new Response(mode === "free" ? JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }] } }) : text, { status: 200 });
  const settings = resolveSettings({ mode, "default-chain": "8453", ...(mode === "key" ? { "api-key": "k" } : {}), ...over });
  return run({ diffText, settings, fetchImpl, sleep: async () => {}, expectedSigner: TEST_SIGNER });
}

for (const mode of ["key", "free"]) {
  test(`${mode} mode: a recent signed answer counts; any other one is no usable answer`, async () => {
    for (const v of ["no_flags_found", "caution"]) assert.equal((await go(mode, sign(answer(v)))).results[0].status, v);
    const bad = {
      unsigned: answer("no_flags_found"),
      changed: { ...sign(answer("no_flags_found")), reason: "changed" },
      "other address": sign(answer("no_flags_found"), { address: OTHER }),
      "other chain": sign(answer("no_flags_found"), { chain: 1 }),
      old: sign(answer("no_flags_found"), { at: Date.now() - 11 * 60_000 }),
      "another signed document": sign(answer("no_flags_found"), { schema: "other/v1" }),
      "no schema": sign(answer("no_flags_found"), { schema: null }),
    };
    for (const [name, body] of Object.entries(bad)) {
      const s = await go(mode, body, { "fail-on-unchecked": "true" });
      assert.equal(s.results[0].status, "unusable", name);
      assert.equal(s.counts.no_flags_found, 0, name);
      assert.equal(s.failed, true, name);
    }
  });
}

test("a stop counts without a signature; an unusable caution still fails under fail-on: caution", async () => {
  assert.equal((await go("key", answer("stop"))).failed, true);
  assert.equal((await go("key", answer("caution"), { "fail-on": "caution" })).failed, true);
});
