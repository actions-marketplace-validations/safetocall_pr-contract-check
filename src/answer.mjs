// SPDX-License-Identifier: MIT
// Reads one SafeToCall answer. Fail closed: anything that is not a well-formed, finished answer is
// never reported as no_flags_found.

export const VERDICTS = ["no_flags_found", "caution", "stop"];

const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function isPartial(answer) {
  return isObj(answer) && (answer.complete === false || (answer.pending !== undefined && answer.pending !== null && answer.pending !== false));
}

export function retryAfterSeconds(answer, fallback = 8) {
  const v = isObj(answer) && isObj(answer.pending) ? Number(answer.pending.retry_after_s) : NaN;
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * { status: "stop" | "caution" | "no_flags_found" | "not_finished" | "unusable", soFar, note }
 * - stop counts even when the answer is not finished (a stop found early stays a stop)
 * - not finished: complete === false or a `pending` block
 * - unusable: not an object, a verdict that is not one of the three words, an empty not_checked[],
 *   or a token answer that says no_flags_found while token.checks_passed is not true
 */
export function classify(answer) {
  if (!isObj(answer)) return { status: "unusable", soFar: null, note: "the answer is not a JSON object" };
  const v = answer.verdict;
  if (!VERDICTS.includes(v)) return { status: "unusable", soFar: null, note: "the answer has no recognised verdict" };
  const partial = isPartial(answer);
  if (v === "stop") return { status: "stop", soFar: "stop", note: partial ? "stop found before the check finished" : null };
  const nc = answer.not_checked;
  if (!Array.isArray(nc) || nc.filter((x) => typeof x === "string" && x.trim()).length === 0) {
    return { status: "unusable", soFar: v, note: "the answer does not list not_checked[]" };
  }
  if (partial) return { status: "not_finished", soFar: v, note: "complete: false (the check was still running)" };
  if (v === "no_flags_found" && isObj(answer.token) && answer.token.checks_passed !== true) {
    return { status: "unusable", soFar: v, note: "token answer without token.checks_passed" };
  }
  return { status: v, soFar: v, note: null };
}

export const notCheckedOf = (answer) =>
  isObj(answer) && Array.isArray(answer.not_checked) ? answer.not_checked.filter((x) => typeof x === "string" && x.trim()) : [];

export const isSigned = (answer) => isObj(answer) && isObj(answer.signature) && typeof answer.signature.signature === "string";
