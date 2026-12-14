// SPDX-License-Identifier: MIT
// A small JSON reader that remembers, for every string that holds an EVM address, its line, its
// key path ("base" > "router") and the chain-like keys around it ({"chainId": 8453, "router": "0x..."}).

const ADDRESS_IN_STRING = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/;
const CHAIN_KEYS = /^(chain|chainid|chain_id|chain-id|chainname|chain_name|network|networkname|network_name|networkid|network_id)$/i;

/**
 * Returns [{line, path: string[], chainKeys: [{key, value}] (closest object at the start)}] for every
 * string value or object key containing an address; or null when the text is not strict JSON.
 */
export function jsonAddressSites(text) {
  const src = String(text);
  let i = 0;
  let line = 1;
  const sites = [];
  const ws = () => {
    while (i < src.length) {
      const c = src[i];
      if (c === "\n") line++;
      if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "﻿") i++;
      else break;
    }
  };
  const fail = () => {
    throw new Error(`not JSON at offset ${i}`);
  };
  const str = () => {
    if (src[i] !== '"') fail();
    const startLine = line;
    i++;
    let out = "";
    while (i < src.length) {
      const c = src[i];
      if (c === '"') {
        i++;
        return { value: out, line: startLine };
      }
      if (c === "\\") {
        const n = src[i + 1];
        const map = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        if (n === "u") {
          out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
          i += 6;
        } else if (n in map) {
          out += map[n];
          i += 2;
        } else fail();
        continue;
      }
      if (c === "\n") fail();
      out += c;
      i++;
    }
    fail();
  };
  // stack of enclosing objects' chain-like primitive members, closest last
  const value = (path, ctx) => {
    ws();
    const c = src[i];
    if (c === "{") {
      i++;
      const members = [];
      const own = [];
      const pendingSites = [];
      ws();
      if (src[i] === "}") {
        i++;
        return { kind: "object" };
      }
      for (;;) {
        ws();
        const k = str();
        ws();
        if (src[i] !== ":") fail();
        i++;
        if (ADDRESS_IN_STRING.test(k.value)) pendingSites.push({ line: k.line, path: [...path], ownIndex: true });
        const childCtx = { parent: ctx, own };
        const v = value([...path, k.value], childCtx);
        members.push([k.value, v]);
        if (CHAIN_KEYS.test(k.value) && (v.kind === "string" || v.kind === "number")) own.push({ key: k.value, value: v.value });
        ws();
        if (src[i] === ",") {
          i++;
          continue;
        }
        if (src[i] === "}") {
          i++;
          break;
        }
        fail();
      }
      for (const s of pendingSites) sites.push({ line: s.line, path: s.path, chainKeys: collect({ parent: ctx, own }) });
      return { kind: "object" };
    }
    if (c === "[") {
      i++;
      ws();
      if (src[i] === "]") {
        i++;
        return { kind: "array" };
      }
      let idx = 0;
      for (;;) {
        value([...path, `[${idx++}]`], ctx);
        ws();
        if (src[i] === ",") {
          i++;
          continue;
        }
        if (src[i] === "]") {
          i++;
          break;
        }
        fail();
      }
      return { kind: "array" };
    }
    if (c === '"') {
      const s = str();
      if (ADDRESS_IN_STRING.test(s.value)) sites.push({ line: s.line, path, ctxRef: ctx });
      return { kind: "string", value: s.value };
    }
    const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?|^true|^false|^null/.exec(src.slice(i, i + 64));
    if (!m) fail();
    i += m[0].length;
    return { kind: /^-?\d/.test(m[0]) ? "number" : "literal", value: /^-?\d/.test(m[0]) ? Number(m[0]) : m[0] };
  };
  // chain-like members from the closest object outwards (the arrays `own` fill while parsing)
  const collect = (ctx) => {
    const out = [];
    for (let c = ctx; c; c = c.parent) out.push(...(c.own || []));
    return out;
  };
  try {
    value([], null);
    ws();
    if (i !== src.length) fail();
  } catch {
    return null;
  }
  return sites.map((s) => ({ line: s.line, path: s.path, chainKeys: s.chainKeys ?? collect(s.ctxRef) }));
}
