// SPDX-License-Identifier: MIT
// One Markdown report (PR comment and job summary). Text from the service or from the diff is
// untrusted: it is escaped so it cannot add links, images, HTML or @mentions.

import { chainLabel } from "./chains.mjs";
import { notCheckedOf } from "./answer.mjs";

export const MARKER = "<!-- safetocall-pr-contract-check -->";
const MAX_COMMENT = 60000;
const MAX_NOT_CHECKED = 12;
const MAX_SKIPPED_ROWS = 40;

const clean = (text, max) => {
  let t = String(text ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[​-‏‪-‮⁠-⁩﻿]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > max) t = t.slice(0, max - 1) + "…";
  return t;
};

/** Plain text, Markdown-escaped (no links, images, HTML, mentions). `cell` also escapes the table pipe. */
export function mdText(text, max = 300) {
  return clean(text, max)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_{}[\]#|~])/g, "\\$1")
    .replace(/@/g, "@​")
    .replace(/:\/\//g, ":​//");
}

/** Inline code (for addresses, paths): backticks and pipes cannot break out. */
export function code(text, max = 200) {
  const t = clean(text, max).replace(/`/g, "'").replace(/\|/g, "\\|");
  return "`" + (t || " ") + "`";
}

export function verdictText(r) {
  switch (r.status) {
    case "stop":
      return r.note ? "**stop** (found before the check finished)" : "**stop**";
    case "caution":
      return "**caution**";
    case "no_flags_found":
      return "no flags found in the checks that ran";
    case "not_finished":
      return r.soFar && r.soFar !== "no_flags_found" ? `not finished (${r.soFar} so far)` : "not finished: no result yet";
    case "unusable":
      return "no usable answer";
    case "error":
      return "not checked (error)";
    case "over_cap":
      return "not checked (over the per-run cap)";
    default:
      return "not checked";
  }
}

const where = (x) => code(`${x.file}:${x.line}`) + (x.alsoAt && x.alsoAt.length ? ` (+${x.alsoAt.length} more)` : "");

export function headline(summary) {
  const c = summary.counts;
  const parts = [];
  for (const [k, label] of [["stop", "stop"], ["caution", "caution"], ["no_flags_found", "no flags found"], ["not_finished", "not finished"], ["error", "error / no usable answer"], ["over_cap", "over the cap"]]) {
    if (c[k]) parts.push(`${label}: ${c[k]}`);
  }
  const counted = parts.length ? ` (${parts.join(", ")})` : "";
  if (summary.failed) return `**This check fails**: ${summary.failReasons.map((x) => mdText(x, 200)).join("; ")}.${counted}`;
  if (!summary.results.length) return "No new contract addresses to check in the changed files.";
  return `This check does not fail on the verdicts below${counted}. Fails on: ${summary.failOnText}.`;
}

/** Full Markdown report. */
export function renderReport(summary) {
  const out = [MARKER, "### SafeToCall: contract addresses added in this pull request", "", headline(summary), ""];
  const order = { stop: 0, caution: 1, not_finished: 2, unusable: 3, error: 4, over_cap: 5, no_flags_found: 6 };
  const rows = [...summary.results].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  if (rows.length) {
    out.push("| Verdict | Address | Chain (from) | Where | Reason |", "|---|---|---|---|---|");
    for (const r of rows) {
      const reason = r.answer ? r.reason : r.error || r.note || "";
      out.push(`| ${verdictText(r)} | ${code(r.address, 42)} | ${mdText(chainLabel(r.chain), 40)} (${mdText(r.how, 60)}) | ${where(r)} | ${mdText(reason, 280)} |`);
    }
    out.push("");
    const withAnswers = rows.filter((r) => r.answer);
    if (withAnswers.length) {
      out.push("<details><summary>What each check did not look at (not_checked), block and signature</summary>", "");
      for (const r of withAnswers) {
        const nc = notCheckedOf(r.answer);
        out.push(`**${code(r.address, 42)} on ${mdText(chainLabel(r.chain), 40)}**: ${verdictText(r)}`);
        const meta = [];
        meta.push(Number.isInteger(r.answer.checked_at_block) ? `checked at block ${r.answer.checked_at_block}` : "block not in this answer");
        meta.push(r.signed ? "signed (verify: POST the answer to https://safetocall.xyz/v1/verify)" : "not signed");
        if (r.attempts > 1) meta.push(`asked ${r.attempts} times`);
        out.push("", meta.join(" · "), "");
        if (nc.length) {
          for (const x of nc.slice(0, MAX_NOT_CHECKED)) out.push(`- ${mdText(x, 240)}`);
          if (nc.length > MAX_NOT_CHECKED) out.push(`- …and ${nc.length - MAX_NOT_CHECKED} more (in the job's JSON report)`);
        } else out.push("- the answer did not list not_checked[]: treated as no usable answer");
        out.push("");
      }
      out.push("</details>", "");
    }
  }
  const skipped = summary.skipped;
  if (skipped.length) {
    out.push(`<details><summary>Addresses seen in the diff and not sent (${skipped.length})</summary>`, "", "| Address | Where | Why not sent |", "|---|---|---|");
    for (const s of skipped.slice(0, MAX_SKIPPED_ROWS)) out.push(`| ${code(s.address, 42)} | ${where(s)} | ${mdText(s.reason, 200)} |`);
    if (skipped.length > MAX_SKIPPED_ROWS) out.push(`| … | | ${skipped.length - MAX_SKIPPED_ROWS} more in the job's JSON report |`);
    out.push("", "</details>", "");
  }
  const notes = [];
  if (summary.badChecksums) notes.push(`${summary.badChecksums} address(es) with a wrong EIP-55 checksum: check them for typos.`);
  if (summary.excludedFiles.length) notes.push(`${summary.excludedFiles.length} changed file(s) with addresses were excluded by path rules.`);
  if (summary.stats.longLinesSkipped) notes.push(`${summary.stats.longLinesSkipped} line(s) longer than 2,000 characters were not read.`);
  if (summary.removedOnly.length) notes.push(`${summary.removedOnly.length} address(es) are removed by this pull request (not checked).`);
  for (const n of notes) out.push(`- ${n}`);
  if (notes.length) out.push("");
  out.push(
    `<sub>Mode: ${mdText(summary.modeText, 120)} · cap ${summary.cap} addresses per run · fails on: ${mdText(summary.failOnText, 80)}. ` +
      "SafeToCall reads public chain data before a transaction; it is not an audit. " +
      "\"no flags found\" covers the checks that ran: read not_checked. Sent to SafeToCall: chain id and address, nothing else.</sub>",
  );
  let text = out.join("\n");
  if (text.length > MAX_COMMENT) text = text.slice(0, MAX_COMMENT) + "\n\n…report cut to fit a comment; the full list is in the job's JSON report.";
  return text;
}
