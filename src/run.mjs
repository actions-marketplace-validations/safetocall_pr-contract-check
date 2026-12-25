// SPDX-License-Identifier: MIT
// Diff -> addresses -> checks -> one summary. Shared by the GitHub Action entry and the local CLI.

import { parseUnifiedDiff } from "./diff.mjs";
import { scanDiff } from "./scan.mjs";
import { makeClient, recordedFetch } from "./client.mjs";
import { classify, isSigned } from "./answer.mjs";
import { answerTrust } from "./trust.mjs";
import { isSupported, knownChainId, hintsFromName, resolveHints } from "./chains.mjs";

export const DEFAULT_CAP = 10;
export const KEYLESS_MAX_CAP = 10; // the free tier allows 10 checks a minute and 30 a day per IP
export const KEY_MAX_CAP = 50; // a free developer key has 100 checks a day; a fresh check uses 2.5
export const FAIL_ON = ["stop", "caution", "never"];

const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v ?? "").trim());
const listOf = (v) =>
  Array.isArray(v)
    ? v.map(String).map((s) => s.trim()).filter(Boolean)
    : String(v ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

function chainValue(v) {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const k = knownChainId(v);
  if (k && k.supported) return k.id;
  const h = resolveHints(hintsFromName(String(v)));
  if (h.kind === "chain") return h.id;
  throw new Error(`default-chain "${String(v).slice(0, 40)}" is not a chain SafeToCall answers for (1, 8453, 42161, 10, 137, 56, 4663)`);
}

/** Merges action inputs (strings; empty = not set) over the JSON config file over the defaults. */
export function resolveSettings(inputs = {}, fileConfig = {}) {
  const pick = (inputKey, fileKey) => {
    const v = inputs[inputKey];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
    return fileConfig[fileKey];
  };
  const apiKey = String(inputs["api-key"] ?? "").trim();
  let mode = String(pick("mode", "mode") ?? "auto").trim().toLowerCase();
  if (mode === "auto") mode = apiKey ? "key" : "free";
  if (!["key", "free", "sample", "offline"].includes(mode)) throw new Error(`mode must be auto, key, free, sample or offline (got "${mode.slice(0, 20)}")`);
  if (mode === "key" && !apiKey) throw new Error("mode key needs api-key (a free developer key from POST https://safetocall.xyz/v1/keys/free, stored as a secret)");
  const failOn = String(pick("fail-on", "fail_on") ?? "stop").trim().toLowerCase();
  if (!FAIL_ON.includes(failOn)) throw new Error(`fail-on must be stop, caution or never (got "${failOn.slice(0, 20)}")`);
  let cap = Number(pick("max-addresses", "max_addresses") ?? DEFAULT_CAP);
  if (!Number.isInteger(cap) || cap < 1) throw new Error("max-addresses must be a whole number of 1 or more");
  const ceiling = mode === "free" || (mode === "offline" && !apiKey) ? KEYLESS_MAX_CAP : KEY_MAX_CAP;
  const capNote = cap > ceiling ? `max-addresses lowered from ${cap} to ${ceiling} for this mode` : null;
  cap = Math.min(cap, ceiling);
  const paths = Array.isArray(fileConfig.paths) ? fileConfig.paths : [];
  const extraPaths = listOf(inputs["chain-paths"]).map((line) => {
    const m = /^(.+?)\s*[=:]\s*([A-Za-z0-9 -]+)$/.exec(line);
    if (!m) throw new Error(`chain-paths lines look like "deployments/base/** = 8453" (got "${line.slice(0, 60)}")`);
    return { glob: m[1].trim(), chain: m[2].trim() };
  });
  return {
    mode,
    apiKey,
    cap,
    capNote,
    failOn,
    failOnUnchecked: truthy(pick("fail-on-unchecked", "fail_on_unchecked")),
    failOnBadChecksum: truthy(pick("fail-on-bad-checksum", "fail_on_bad_checksum")),
    timeoutMs: Math.max(5, Math.min(120, Number(pick("timeout-seconds", "timeout_seconds") ?? 30) || 30)) * 1000,
    scan: {
      defaultChain: chainValue(pick("default-chain", "default_chain")),
      paths: [...extraPaths, ...paths],
      exclude: [...listOf(inputs["exclude-paths"]), ...listOf(fileConfig.exclude)],
      include: [...listOf(inputs["include-paths"]), ...listOf(fileConfig.include)],
      includeComments: truthy(pick("include-comments", "include_comments")),
      checkMoved: truthy(pick("check-moved", "check_moved")),
      ignoreAddresses: [...listOf(inputs["ignore-addresses"]), ...listOf(fileConfig.ignore_addresses)],
      defaultExcludes: fileConfig.default_excludes === false || String(inputs["default-excludes"] ?? "").trim().toLowerCase() === "false" ? false : true,
    },
  };
}

const MODE_TEXT = {
  key: "API key (full signed answers from GET /v1/check)",
  free: "free tier without a key (remote MCP; condensed answers; 30 checks a day per IP)",
  sample: "demo addresses (/v1/sample)",
  offline: "offline (recorded answers, no network)",
};

/**
 * run({ diffText, readFile, settings, fetchImpl?, sleep?, answersDir?, recordDir?, log?, expectedSigner? }) -> summary
 */
export async function run({ diffText, readFile = () => null, settings, fetchImpl, sleep, answersDir, recordDir, log = () => {}, expectedSigner }) {
  const files = parseUnifiedDiff(diffText);
  const scan = scanDiff(files, { readFile, config: settings.scan });
  const toCheck = scan.items.filter((i) => i.status === "to_check");
  const now = toCheck.slice(0, settings.cap);
  const later = toCheck.slice(settings.cap);
  const offline = settings.mode === "offline";
  const transport = offline ? (settings.apiKey ? "key" : "free") : settings.mode;
  const client = makeClient({
    mode: settings.mode,
    transport,
    apiKey: settings.apiKey,
    fetchImpl: offline ? recordedFetch(answersDir) : fetchImpl ?? globalThis.fetch,
    timeoutMs: settings.timeoutMs,
    sleep,
    recordDir,
  });
  const results = [];
  let fatal = null;
  for (const item of now) {
    if (fatal) {
      results.push({ ...item, status: "error", error: `not checked: ${fatal}`, answer: null });
      continue;
    }
    log(`checking ${item.address} on chain ${item.chain}`);
    const r = await client.check(item.chain, item.address);
    if (r.answer) {
      let c = classify(r.answer);
      // Live answers (key and free mode) must be signed for this chain and address and at most 10 minutes old; a stop
      // counts in any case. The sample route and recorded answers are demos and keep their own dates.
      if ((settings.mode === "key" || settings.mode === "free") && ["no_flags_found", "caution"].includes(c.status)) {
        const t = answerTrust({ raw: r.answer, rawText: r.rawText }, { chain_id: item.chain, address: item.address }, { expectedSigner });
        if (!t.ok) c = { status: "unusable", soFar: c.soFar, note: t.reason };
      }
      results.push({
        ...item,
        status: c.status,
        soFar: c.soFar,
        note: c.note,
        answer: r.answer,
        reason: c.status !== "unusable" && typeof r.answer.reason === "string" ? r.answer.reason : c.note ?? "",
        signed: isSigned(r.answer),
        attempts: r.attempts,
      });
    } else {
      results.push({ ...item, status: "error", error: r.error, answer: null, attempts: r.attempts });
      if (r.fatal) fatal = r.error;
    }
  }
  for (const item of later) results.push({ ...item, status: "over_cap", error: `over the per-run cap of ${settings.cap}`, answer: null });

  const counts = { stop: 0, caution: 0, no_flags_found: 0, not_finished: 0, error: 0, over_cap: 0 };
  for (const r of results) counts[r.status === "unusable" ? "error" : r.status]++;
  const skipped = scan.items.filter((i) => i.status === "skipped");
  const badChecksums = skipped.filter((s) => s.badChecksum).length;
  const failReasons = [];
  if (settings.failOn !== "never" && counts.stop) failReasons.push(`${counts.stop} stop verdict(s)`);
  if (settings.failOn === "caution") {
    const cautionish = counts.caution + results.filter((r) => ["not_finished", "unusable"].includes(r.status) && r.soFar === "caution").length;
    if (cautionish) failReasons.push(`${cautionish} caution verdict(s) (fail-on: caution)`);
  }
  if (settings.failOnUnchecked) {
    const unchecked = counts.not_finished + counts.error + counts.over_cap;
    if (unchecked) failReasons.push(`${unchecked} address(es) without a finished answer (fail-on-unchecked)`);
  }
  if (settings.failOnBadChecksum && badChecksums) failReasons.push(`${badChecksums} address(es) with a wrong EIP-55 checksum`);
  return {
    results,
    skipped,
    removedOnly: scan.removedOnly,
    excludedFiles: scan.excludedFiles,
    stats: scan.stats,
    counts,
    badChecksums,
    failed: failReasons.length > 0,
    failReasons,
    cap: settings.cap,
    capNote: settings.capNote,
    mode: settings.mode,
    modeText: MODE_TEXT[settings.mode] + (settings.capNote ? `; ${settings.capNote}` : ""),
    failOnText: settings.failOn === "never" ? "nothing (report without failing)" : settings.failOn === "caution" ? "stop or caution" : "stop",
  };
}

/** Summary without the raw answers' bulk, for the JSON report file. */
export function reportJson(summary) {
  return {
    schema: "safetocall-pr-contract-check/v0.1",
    failed: summary.failed,
    fail_reasons: summary.failReasons,
    counts: summary.counts,
    cap: summary.cap,
    mode: summary.mode,
    results: summary.results.map((r) => ({
      address: r.address,
      chain: r.chain,
      chain_from: r.how,
      file: r.file,
      line: r.line,
      also_at: r.alsoAt,
      status: r.status,
      so_far: r.soFar ?? null,
      reason: r.answer ? r.reason : r.error ?? r.note ?? null,
      checked_at_block: r.answer && Number.isInteger(r.answer.checked_at_block) ? r.answer.checked_at_block : null,
      not_checked: r.answer && Array.isArray(r.answer.not_checked) ? r.answer.not_checked : [],
      signed: Boolean(r.signed),
      answer: r.answer ?? null,
    })),
    skipped: summary.skipped.map((s) => ({ address: s.address, file: s.file, line: s.line, also_at: s.alsoAt, reason: s.reason })),
    removed_only: summary.removedOnly,
    excluded_files: summary.excludedFiles,
    stats: summary.stats,
  };
}

export { isSupported };
