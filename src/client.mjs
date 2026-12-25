// SPDX-License-Identifier: MIT
// SafeToCall client for the action. It talks to https://safetocall.xyz and to no other host.
// What it sends: the chain id and the address. Nothing about the repository.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { isPartial, retryAfterSeconds } from "./answer.mjs";

export const ORIGIN = "https://safetocall.xyz";
export const MCP_TOOL = "check_contract_before_send";
export const USER_AGENT = "safetocall-pr-contract-check/0.2.0";
const MAX_BODY = 2 * 1024 * 1024;
const MAX_WAIT_S = 65;

export const MODES = ["key", "free", "sample", "offline"];

/** URL and request options for one check, by mode. */
export function buildRequest(mode, chain, address, apiKey) {
  const headers = { accept: "application/json", "user-agent": USER_AGENT };
  if (mode === "key") {
    if (!apiKey) throw new Error("mode key needs an api-key");
    const q = new URLSearchParams({ chain_id: String(chain), address });
    return { url: `${ORIGIN}/v1/check?${q}`, init: { method: "GET", headers: { ...headers, authorization: `Bearer ${apiKey}` } } };
  }
  if (mode === "sample") {
    return { url: `${ORIGIN}/v1/sample/${chain}/${address}`, init: { method: "GET", headers } };
  }
  // free: the remote MCP tool, no key (rate-limited per IP; condensed answer)
  return {
    url: `${ORIGIN}/mcp`,
    init: {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: MCP_TOOL, arguments: { chain_id: chain, address } } }),
    },
  };
}

/** The tool answer inside a JSON-RPC tools/call response (plain JSON or SSE). Throws on errors. */
export function parseMcpBody(text) {
  return readMcpBody(text).data;
}

/** The same with the text of the answer as received: the signature check needs it (numbers like 7.0). */
export function readMcpBody(text) {
  const t = String(text).trim();
  const candidates = t.startsWith("{") ? [t] : t.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).reverse();
  let msg = null;
  for (const c of candidates) {
    try {
      const p = JSON.parse(c);
      if (p && typeof p === "object" && !Array.isArray(p)) {
        msg = p;
        break;
      }
    } catch {
      /* next */
    }
  }
  if (!msg) throw new Error("the MCP answer was not JSON-RPC");
  if (msg.error) throw new Error(`MCP error: ${String(msg.error.message ?? "").slice(0, 160)}`);
  const result = msg.result;
  if (!result || typeof result !== "object") throw new Error("the MCP answer has no result");
  let data = null;
  let rawText;
  for (const item of Array.isArray(result.content) ? result.content : []) {
    if (item && item.type === "text") {
      try {
        data = JSON.parse(String(item.text ?? ""));
        rawText = String(item.text ?? "");
      } catch {
        data = null;
      }
      break;
    }
  }
  if ((!data || typeof data !== "object") && result.structuredContent && typeof result.structuredContent === "object") data = result.structuredContent;
  if (result.isError) throw new Error(`the tool refused: ${String(data?.error ?? "isError").slice(0, 160)}`);
  if (!data || typeof data !== "object") throw new Error("the MCP answer had no JSON content");
  return { data, rawText };
}

/**
 * Offline fetch: serves recorded answers from a folder, never the network. A file per address,
 * `<chain>-<address lower>.json`, holding an answer object, or {"responses": [{status, headers, body}, ...]}
 * served in order (the last one repeats). Requests for other hosts are refused.
 */
export function recordedFetch(dir) {
  const served = new Map();
  return async (url, init = {}) => {
    const u = new URL(url);
    if (u.origin !== ORIGIN) throw new Error(`offline fetch refused a request to ${u.origin}`);
    let chain;
    let address;
    let m;
    if ((m = /^\/v1\/sample\/(\d+)\/(0x[0-9a-fA-F]{40})$/.exec(u.pathname))) [chain, address] = [m[1], m[2]];
    else if (u.pathname === "/v1/check") [chain, address] = [u.searchParams.get("chain_id"), u.searchParams.get("address")];
    else if (u.pathname === "/mcp") {
      const args = JSON.parse(init.body).params.arguments;
      [chain, address] = [String(args.chain_id), args.address];
    } else throw new Error(`offline fetch: unknown route ${u.pathname}`);
    const file = join(dir, `${chain}-${String(address).toLowerCase()}.json`);
    if (!existsSync(file)) return new Response(JSON.stringify({ error: "no recorded answer for this address" }), { status: 404, headers: { "content-type": "application/json" } });
    const rec = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(rec.responses) ? rec.responses : [{ status: 200, body: rec }];
    const n = served.get(file) ?? 0;
    served.set(file, n + 1);
    const r = list[Math.min(n, list.length - 1)];
    let body = typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? null);
    if (u.pathname === "/mcp" && r.status === 200 && typeof r.body === "object" && !r.mcp_raw) {
      body = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(r.body) }] } });
    }
    return new Response(body, { status: r.status ?? 200, headers: { "content-type": "application/json", ...(r.headers || {}) } });
  };
}

const sleepReal = (ms) => new Promise((res) => setTimeout(res, ms));

/**
 * makeClient({ mode, apiKey, fetchImpl, timeoutMs, sleep, recordDir })
 * .check(chain, address) -> { answer, rawText, error, httpStatus, attempts, fatal }
 * One retry at most: after complete:false (waits pending.retry_after_s), after HTTP 429 (Retry-After),
 * or after a network error / timeout / 5xx. `fatal` = later checks would fail the same way (bad key, no checks left).
 */
export function makeClient({ mode, apiKey = "", fetchImpl = globalThis.fetch, timeoutMs = 30000, sleep = sleepReal, recordDir = null, transport = mode }) {
  const one = async (chain, address) => {
    const { url, init } = buildRequest(transport, chain, address, apiKey);
    if (new URL(url).origin !== ORIGIN) throw new Error("refusing a host other than safetocall.xyz");
    let res;
    try {
      res = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      const timeout = e && (e.name === "TimeoutError" || e.name === "AbortError");
      return { kind: "transient", error: timeout ? `no answer within ${Math.round(timeoutMs / 1000)} s` : `network error: ${String(e?.message ?? e).slice(0, 120)}` };
    }
    const text = await res.text();
    if (text.length > MAX_BODY) return { kind: "error", status: res.status, error: "answer too large" };
    if (recordDir) {
      mkdirSync(recordDir, { recursive: true });
      const file = join(recordDir, `${chain}-${address.toLowerCase()}.json`);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { responses: [] };
      prev.responses.push({
        status: res.status,
        headers: Object.fromEntries(["retry-after", "access-control-allow-origin", "content-type"].filter((h) => res.headers.get(h)).map((h) => [h, res.headers.get(h)])),
        body,
        recorded_at: new Date().toISOString(),
        route: new URL(url).pathname,
      });
      writeFileSync(file, JSON.stringify(prev, null, 2) + "\n");
    }
    const status = res.status;
    if (status === 429) return { kind: "rate", status, retryAfter: Number(res.headers.get("retry-after")) || 30, error: "rate limited (HTTP 429)" };
    if (status === 401) return { kind: "fatal", status, error: "the API key was not accepted (HTTP 401)" };
    if (status === 402) return { kind: "fatal", status, error: "no checks left on this key (HTTP 402); nothing was charged" };
    if (status === 403) {
      const msg = transport === "sample" ? "the sample route answers the demo addresses and nothing else (HTTP 403)" : "refused (HTTP 403)";
      return { kind: transport === "sample" ? "error" : "fatal", status, error: msg };
    }
    if (status >= 500) return { kind: "transient", status, error: `service error (HTTP ${status}); nothing was charged` };
    if (status < 200 || status >= 300) {
      let detail = "";
      try {
        const j = JSON.parse(text);
        const d = j && (j.error ?? j.detail ?? j.message);
        if (typeof d === "string") detail = `: ${d.slice(0, 160)}`;
      } catch {
        /* not JSON */
      }
      return { kind: "error", status, error: `HTTP ${status}${detail}` };
    }
    try {
      const got = transport === "free" ? readMcpBody(text) : { data: JSON.parse(text), rawText: text };
      return { kind: "ok", status, answer: got.data, rawText: got.rawText };
    } catch (e) {
      return { kind: "error", status, error: String(e.message).slice(0, 160) };
    }
  };

  return {
    mode,
    async check(chain, address) {
      let r = await one(chain, address);
      let attempts = 1;
      if (r.kind === "ok" && isPartial(r.answer) && r.answer.verdict !== "stop") {
        await sleep(Math.min(20, Math.max(2, retryAfterSeconds(r.answer))) * 1000);
        r = await one(chain, address);
        attempts++;
      } else if (r.kind === "rate" && r.retryAfter <= MAX_WAIT_S) {
        await sleep(Math.max(1, r.retryAfter) * 1000);
        r = await one(chain, address);
        attempts++;
      } else if (r.kind === "transient") {
        await sleep(3000);
        r = await one(chain, address);
        attempts++;
      }
      if (r.kind === "ok") return { answer: r.answer, rawText: r.rawText, error: null, httpStatus: r.status, attempts, fatal: false };
      return { answer: null, error: r.error, httpStatus: r.status ?? null, attempts, fatal: r.kind === "fatal" || (r.kind === "rate" && r.retryAfter > MAX_WAIT_S) };
    },
  };
}
