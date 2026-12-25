// SPDX-License-Identifier: MIT
// The local check of an answer (signature, address, chain, age), no network. Built from src/answer-trust.ts of the
// npm package `safetocall` 0.5.0, so this action needs no install step.
// npm safetocall 0.5.0: src/ethsig.ts
var MASK = (1n << 64n) - 1n;
var RC = [
  0x0000000000000001n,
  0x0000000000008082n,
  0x800000000000808an,
  0x8000000080008000n,
  0x000000000000808bn,
  0x0000000080000001n,
  0x8000000080008081n,
  0x8000000000008009n,
  0x000000000000008an,
  0x0000000000000088n,
  0x0000000080008009n,
  0x000000008000000an,
  0x000000008000808bn,
  0x800000000000008bn,
  0x8000000000008089n,
  0x8000000000008003n,
  0x8000000000008002n,
  0x8000000000000080n,
  0x000000000000800an,
  0x800000008000000an,
  0x8000000080008081n,
  0x8000000000008080n,
  0x0000000080000001n,
  0x8000000080008008n
];
var ROT = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14]
];
function rol(x, n) {
  const k = BigInt(n % 64);
  return k === 0n ? x : (x << k | x >> 64n - k) & MASK;
}
function f1600(a) {
  for (const rc of RC) {
    const c = [0, 1, 2, 3, 4].map((x) => a[x][0] ^ a[x][1] ^ a[x][2] ^ a[x][3] ^ a[x][4]);
    const d = [0, 1, 2, 3, 4].map((x) => c[(x + 4) % 5] ^ rol(c[(x + 1) % 5], 1));
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) a[x][y] ^= d[x];
    const b = [0, 1, 2, 3, 4].map(() => [0n, 0n, 0n, 0n, 0n]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y][(2 * x + 3 * y) % 5] = rol(a[x][y], ROT[x][y]);
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++) a[x][y] = b[x][y] ^ ~b[(x + 1) % 5][y] & MASK & b[(x + 2) % 5][y];
    a[0][0] ^= rc;
  }
}
function keccak256(data) {
  const rate = 136;
  const padded = new Uint8Array(Math.ceil((data.length + 1) / rate) * rate);
  padded.set(data);
  padded[data.length] = 1;
  padded[padded.length - 1] |= 128;
  const a = [0, 1, 2, 3, 4].map(() => [0n, 0n, 0n, 0n, 0n]);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 7; j >= 0; j--) lane = lane << 8n | BigInt(padded[off + 8 * i + j]);
      a[i % 5][Math.floor(i / 5)] ^= lane;
    }
    f1600(a);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    let lane = a[i % 5][Math.floor(i / 5)];
    for (let j = 0; j < 8; j++) {
      out[8 * i + j] = Number(lane & 0xffn);
      lane >>= 8n;
    }
  }
  return out;
}
function hexToBytes(hex) {
  const h = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) throw new Error("not hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}
function bytesToHex(b) {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}
var P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
var N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
var G = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n
];
function mod(a, m) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}
function inv(a, m) {
  let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1n) throw new Error("no inverse");
  return mod(s0, m);
}
function powMod(b, e, m) {
  let r = 1n;
  let x = mod(b, m);
  while (e > 0n) {
    if (e & 1n) r = r * x % m;
    x = x * x % m;
    e >>= 1n;
  }
  return r;
}
function add(p, q) {
  if (p === null) return q;
  if (q === null) return p;
  let m;
  if (p[0] === q[0]) {
    if (mod(p[1] + q[1], P) === 0n) return null;
    m = mod(3n * p[0] * p[0] * inv(2n * p[1], P), P);
  } else {
    m = mod((q[1] - p[1]) * inv(q[0] - p[0], P), P);
  }
  const x = mod(m * m - p[0] - q[0], P);
  return [x, mod(m * (p[0] - x) - p[1], P)];
}
function mul(k, p) {
  let r = null;
  let q = p;
  while (k > 0n) {
    if (k & 1n) r = add(r, q);
    q = add(q, q);
    k >>= 1n;
  }
  return r;
}
function toBig(b) {
  return b.length === 0 ? 0n : BigInt("0x" + bytesToHex(b));
}
function to32(x) {
  return hexToBytes(x.toString(16).padStart(64, "0"));
}
function recoverPersonalSign(message, signature) {
  const body = new TextEncoder().encode(message);
  const prefix = new TextEncoder().encode(`Ethereum Signed Message:
${body.length}`);
  const pre = new Uint8Array(prefix.length + body.length);
  pre.set(prefix);
  pre.set(body, prefix.length);
  return recoverDigest(keccak256(pre), signature);
}
function recoverDigest(digest, signature) {
  if (digest.length !== 32) throw new Error("digest must be 32 bytes");
  let raw;
  try {
    raw = hexToBytes(signature);
  } catch {
    throw new Error("signature is not hex");
  }
  if (raw.length !== 65) throw new Error("signature must be 65 bytes");
  const r = toBig(raw.slice(0, 32));
  const s = toBig(raw.slice(32, 64));
  let v = raw[64];
  if (v === 27 || v === 28) v -= 27;
  if (v !== 0 && v !== 1 || r <= 0n || r >= N || s <= 0n || s > N / 2n) throw new Error("signature values out of range");
  const e = toBig(digest);
  const y2 = mod(powMod(r, 3n, P) + 7n, P);
  let y = powMod(y2, (P + 1n) / 4n, P);
  if (y * y % P !== y2) throw new Error("signature r is not on the curve");
  if (Number(y & 1n) !== v) y = P - y;
  const ri = inv(r, N);
  const q = add(mul(mod(s * ri, N), [r, y]), mul(mod(-e * ri, N), G));
  if (q === null) throw new Error("signature recovers no key");
  const pub = new Uint8Array(64);
  pub.set(to32(q[0]));
  pub.set(to32(q[1]), 32);
  return "0x" + bytesToHex(keccak256(pub).slice(12));
}

// npm safetocall 0.5.0: src/verify.ts
var SAFETOCALL_SIGNER = "0x78585402AD09c20c006dF142ab7d7054B5B4B31f";
var K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
function sha256(data) {
  const h = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
  const bitLen = data.length * 8;
  const padded = new Uint8Array(data.length + 9 + 63 >> 6 << 6);
  padded.set(data);
  padded[data.length] = 128;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
  view.setUint32(padded.length - 4, bitLen >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x, n) => x >>> n | x << 32 - n;
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a2 = w[i - 15];
      const b2 = w[i - 2];
      const s0 = rotr(a2, 7) ^ rotr(a2, 18) ^ a2 >>> 3;
      const s1 = rotr(b2, 17) ^ rotr(b2, 19) ^ b2 >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]];
    for (let i = 0; i < 64; i++) {
      const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] >>> 0;
      const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + (a & b ^ a & c ^ b & c) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = d + t1 >>> 0;
      d = c;
      c = b;
      b = a;
      a = t1 + t2 >>> 0;
    }
    h[0] = h[0] + a >>> 0;
    h[1] = h[1] + b >>> 0;
    h[2] = h[2] + c >>> 0;
    h[3] = h[3] + d >>> 0;
    h[4] = h[4] + e >>> 0;
    h[5] = h[5] + f >>> 0;
    h[6] = h[6] + g >>> 0;
    h[7] = h[7] + hh >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]);
  return out;
}
var Num = class {
  constructor(text) {
    this.text = text;
  }
  text;
};
function parseJson(text) {
  let i = 0;
  const ws = () => {
    while (i < text.length && " 	\n\r".includes(text[i])) i++;
  };
  const fail = (what) => {
    throw new Error(`answer is not JSON (${what} at ${i})`);
  };
  const str = () => {
    const start = i;
    i++;
    for (; ; ) {
      if (i >= text.length) fail("unterminated string");
      const ch = text[i];
      if (ch === '"') break;
      if (ch === "\\") i += 2;
      else if (ch.charCodeAt(0) < 32) fail("control character in string");
      else i++;
    }
    i++;
    return JSON.parse(text.slice(start, i));
  };
  const value = () => {
    ws();
    const ch = text[i];
    if (ch === "{") {
      i++;
      const m2 = /* @__PURE__ */ new Map();
      ws();
      if (text[i] === "}") {
        i++;
        return m2;
      }
      for (; ; ) {
        ws();
        if (text[i] !== '"') fail("expected a key");
        const k = str();
        ws();
        if (text[i] !== ":") fail("expected ':'");
        i++;
        m2.set(k, value());
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return m2;
        }
        fail("expected ',' or '}'");
      }
    }
    if (ch === "[") {
      i++;
      const a = [];
      ws();
      if (text[i] === "]") {
        i++;
        return a;
      }
      for (; ; ) {
        a.push(value());
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return a;
        }
        fail("expected ',' or ']'");
      }
    }
    if (ch === '"') return str();
    for (const [word, v2] of [["true", true], ["false", false], ["null", null]]) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return v2;
      }
    }
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
    if (!m) return fail("unexpected character");
    i += m[0].length;
    return new Num(m[0]);
  };
  const v = value();
  ws();
  if (i !== text.length) fail("trailing text");
  return v;
}
function fromJs(v) {
  if (v === null || v === void 0) return null;
  if (typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "number") return new Num(Number.isInteger(v) && Math.abs(v) < 2 ** 63 ? BigInt(v).toString() : String(v));
  if (typeof v === "bigint") return new Num(v.toString());
  if (Array.isArray(v)) return v.map(fromJs);
  if (typeof v === "object") {
    const m = /* @__PURE__ */ new Map();
    for (const [k, x] of Object.entries(v)) if (x !== void 0) m.set(k, fromJs(x));
    return m;
  }
  return String(v);
}
function pythonFloatRepr(x) {
  if (!Number.isFinite(x)) throw new Error("not a finite number");
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mant, expText] = x.toExponential().split("e");
  const e = Number(expText);
  const neg = mant.startsWith("-");
  const digits = mant.replace("-", "").replace(".", "");
  let s;
  if (e >= 16 || e < -4) {
    s = (digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits) + "e" + (e < 0 ? "-" : "+") + String(Math.abs(e)).padStart(2, "0");
  } else if (e >= 0) {
    s = digits.length <= e + 1 ? digits + "0".repeat(e + 1 - digits.length) + ".0" : `${digits.slice(0, e + 1)}.${digits.slice(e + 1)}`;
  } else {
    s = "0." + "0".repeat(-e - 1) + digits;
  }
  return (neg ? "-" : "") + s;
}
function numText(n) {
  if (/[.eE]/.test(n.text)) return pythonFloatRepr(Number(n.text));
  return BigInt(n.text).toString();
}
function byCodePoint(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}
function canonical(v) {
  if (v === null) return "null";
  if (v === true) return "true";
  if (v === false) return "false";
  if (typeof v === "string") return JSON.stringify(v);
  if (v instanceof Num) return numText(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const keys = [...v.keys()].sort(byCodePoint);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v.get(k))}`).join(",")}}`;
}
function sha256Hex(s) {
  return "0x" + bytesToHex(sha256(new TextEncoder().encode(s)));
}
function toChecksumAddress(address) {
  const a = address.toLowerCase().replace(/^0x/, "");
  const h = bytesToHex(keccak256(new TextEncoder().encode(a))).replace(/^0x/, "");
  let out = "0x";
  for (let i = 0; i < a.length; i++) out += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
  return out;
}
function plain(v) {
  if (v instanceof Num) return Number(v.text);
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  return v === void 0 ? null : v;
}
function verifySignatureOffline(message, signature, opts = {}) {
  const expected = opts.expectedSigner ?? SAFETOCALL_SIGNER;
  if (typeof message !== "string" || typeof signature !== "string") {
    return { valid: false, offline: true, reason: "message and signature must be strings" };
  }
  let recovered;
  try {
    recovered = toChecksumAddress(recoverPersonalSign(message, signature));
  } catch (e) {
    return { valid: false, offline: true, reason: `bad signature: ${e instanceof Error ? e.message : String(e)}` };
  }
  const ok = recovered.toLowerCase() === expected.toLowerCase();
  const out = { valid: ok, offline: true, recovered_signer: recovered, service_signer: expected };
  if (!ok) out.reason = "signature is not from this service's key";
  try {
    const fields = JSON.parse(message);
    if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error("not an object");
    out.signed_fields = fields;
  } catch {
    return { ...out, valid: false, reason: "message is not SafeToCall signed JSON" };
  }
  return out;
}
var PARSED_NOTE = " (the answer was given as a parsed object: JSON.parse turns a number like 7.0 into 7 and rounds integers above 2^53, which changes the hash; pass the answer text as received, result.rawText, or use verifyAnswer)";
function verifyAnswerOffline(answer, opts = {}) {
  let tree;
  try {
    tree = typeof answer === "string" ? parseJson(answer) : fromJs(answer);
  } catch (e) {
    return { valid: false, offline: true, reason: e instanceof Error ? e.message : "answer is not JSON" };
  }
  if (!(tree instanceof Map)) return { valid: false, offline: true, reason: "answer must be a JSON object" };
  const sig = tree.get("signature");
  const message = sig instanceof Map ? sig.get("message") : void 0;
  const signature = sig instanceof Map ? sig.get("signature") : void 0;
  if (typeof message !== "string" || !message || typeof signature !== "string" || !signature) {
    return { valid: false, offline: true, reason: "answer has no signature block" };
  }
  const out = verifySignatureOffline(message, signature, opts);
  if (!out.valid) return out;
  const msg = out.signed_fields;
  const sk = msg.signed_keys;
  let extra = null;
  let body;
  if (sk !== void 0 && sk !== null) {
    const ua = msg.unsigned_allowed ?? [];
    if (!Array.isArray(sk) || !sk.every((k) => typeof k === "string") || !Array.isArray(ua)) {
      return { ...out, valid: false, reason: "signed_keys in the signed message is not a list of field names" };
    }
    const keys = sk;
    const missing = keys.filter((k) => !tree.has(k)).sort();
    if (missing.length) return { ...out, valid: false, reason: `a signed field was removed from the answer: ${missing.slice(0, 5).join(", ")}` };
    extra = [...tree.keys()].filter((k) => !keys.includes(k) && k !== "signature").sort();
    const bad = extra.filter((k) => !ua.includes(k));
    if (bad.length) {
      return { ...out, valid: false, reason: `the answer has fields that are neither signed nor allowed unsigned: ${bad.slice(0, 5).join(", ")}` };
    }
    body = new Map(keys.filter((k) => tree.has(k) && k !== "signature").map((k) => [k, tree.get(k)]));
  } else {
    body = new Map([...tree].filter(([k]) => k !== "signature"));
  }
  const digest = sha256Hex(canonical(body));
  if (digest !== msg.response_sha256) {
    return {
      ...out,
      valid: false,
      body_hash_matches: false,
      reason: "signature is genuine but the answer body was modified (hash mismatch)" + (typeof answer === "string" ? "" : PARSED_NOTE),
      computed_sha256: digest
    };
  }
  for (const [kAns, kMsg] of [
    ["verdict", "verdict"],
    ["checked_at_block", "block"]
  ]) {
    const a = plain(tree.get(kAns));
    const m = msg[kMsg] === void 0 ? null : msg[kMsg];
    if (a !== m) return { ...out, valid: false, reason: `${kAns} differs from the signed value` };
  }
  const result = { ...out, body_hash_matches: true };
  if (extra !== null) {
    result.signed_keys = [...sk];
    result.unsigned_keys = extra;
    result.note = "condensed free answer: the signature covers signed_keys; unsigned_keys are links / notes added by the free route and are not covered";
  }
  return result;
}

// npm safetocall 0.5.0: src/answer-trust.ts
var MAX_ANSWER_AGE_MS = 10 * 6e4;
var MAX_ANSWER_AGE_LIMIT_MS = 60 * 6e4;
var MAX_CLOCK_SKEW_MS = 2 * 6e4;
var USED_FIELDS = ["verdict", "reason", "not_checked", "complete", "verdict_signals", "query", "pretx_check_v1", "token", "flags", "account", "gate"];
var RANK = { no_flags_found: 0, caution: 1, stop: 2 };
var isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function signedForm(answer) {
  if (typeof answer.rawText === "string") return answer.rawText;
  if (!isObj(answer.raw)) return null;
  if (answer.raw.source !== "free_mcp") return answer.raw;
  const { source: _source, ...rest } = answer.raw;
  return rest;
}
function answerTrust(answer, request, opts = {}) {
  const out = { ok: false, reason: null, signature_valid: false, signed_at: null, age_seconds: null };
  const no = (reason) => ({ ...out, reason });
  try {
    const form = signedForm(answer);
    if (form === null) return no("the answer is not a JSON object");
    const v = verifyAnswerOffline(form, { expectedSigner: opts.expectedSigner ?? SAFETOCALL_SIGNER });
    if (!v.valid) return no(v.reason ?? "the signature does not match");
    const signed = v.signed_fields;
    if (!isObj(signed) || signed.service !== "SafeToCall") return no("the signed text is not a SafeToCall answer");
    if (typeof signed.schema !== "string" || !/^safetocall\/v\d+(\.\d+)*$/.test(signed.schema)) return no("the signed text is not a contract check (its schema is not safetocall/v...)");
    out.signature_valid = true;
    out.signed_at = typeof signed.signed_at === "string" ? signed.signed_at : null;
    const at = out.signed_at !== null && /Z$/.test(out.signed_at) ? Date.parse(out.signed_at) : NaN;
    const age = (opts.now ? opts.now().getTime() : Date.now()) - at;
    if (Number.isFinite(age)) out.age_seconds = Math.round(age / 1e3);
    if (String(signed.address).toLowerCase() !== request.address.toLowerCase()) return no("the answer was signed for another address");
    if (typeof signed.chain_id !== "number" || signed.chain_id !== Number(request.chain_id)) return no("the answer was signed for another chain");
    const raw = typeof form === "string" ? JSON.parse(form) : form;
    if (Array.isArray(signed.signed_keys)) {
      const loose = USED_FIELDS.filter((k) => Object.prototype.hasOwnProperty.call(raw, k) && !signed.signed_keys.includes(k));
      if (loose.length) return no(`the signature does not cover: ${loose.join(", ")}`);
    }
    const q = raw.query;
    if (isObj(q)) {
      if (q.chain_id !== void 0 && Number(q.chain_id) !== Number(request.chain_id)) return no("the answer is about another chain");
      if (typeof q.address === "string" && q.address.toLowerCase() !== request.address.toLowerCase()) return no("the answer is about another address");
    }
    const attached = isObj(raw.pretx_check_v1) && isObj(raw.pretx_check_v1.response) ? raw.pretx_check_v1.response.verdict : void 0;
    if (attached !== void 0 && !(RANK[String(attached)] <= RANK[String(raw.verdict)])) return no("the attached pre-transaction check is stricter than the answer");
    if (!Number.isFinite(age)) return no("the answer does not say when it was signed");
    const wanted = opts.maxAnswerAgeMs === void 0 ? MAX_ANSWER_AGE_MS : Number(opts.maxAnswerAgeMs);
    const max = Math.min(Number.isFinite(wanted) ? wanted : MAX_ANSWER_AGE_MS, MAX_ANSWER_AGE_LIMIT_MS);
    if (age > max) return no(`the answer was signed ${out.age_seconds} s ago; the limit is ${Math.round(max / 1e3)} s (is this computer's clock right?)`);
    if (age < -MAX_CLOCK_SKEW_MS) return no(`the answer was signed ${-out.age_seconds} s in the future (is this computer's clock right?)`);
    return { ...out, ok: true };
  } catch (e) {
    return no(`the signature could not be checked: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
  }
}
function signatureCheck(result, opts = {}) {
  const t = answerTrust(result, result.request, opts);
  const note = t.ok ? `signature valid, signed ${Math.max(0, t.age_seconds ?? 0)} s ago` : t.signature_valid ? `signature valid, but do not use this answer for a decision: ${t.reason}` : `signature not valid, do not rely on this answer: ${t.reason}`;
  return { checked_here: true, usable: t.ok, valid: t.signature_valid, signed_at: t.signed_at, age_seconds: t.age_seconds, note };
}
var NO_CODE_TEXT = /^address has no contract code\b/i;
var strings = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim() !== "") : [];
function onlyNoContractCode(raw) {
  if (!isObj(raw) || raw.verdict !== "caution" || raw.complete === false || raw.pending) return false;
  const signals = strings(raw.verdict_signals);
  if (signals.length > 1) return false;
  const reasons = isObj(raw.pretx_check_v1) && isObj(raw.pretx_check_v1.response) ? raw.pretx_check_v1.response.reasons : null;
  if (Array.isArray(reasons) && reasons.length > 0) return reasons.every((r) => isObj(r) && r.code === "not_a_contract");
  if (typeof raw.reason !== "string" || !NO_CODE_TEXT.test(raw.reason) || !signals.every((s) => NO_CODE_TEXT.test(s))) return false;
  return isObj(raw.flags) && raw.flags.is_contract === false || isObj(raw.account) && typeof raw.account.type === "string" && /^eoa(?:$|-or-empty)/.test(raw.account.type);
}
export {
  MAX_ANSWER_AGE_LIMIT_MS,
  MAX_ANSWER_AGE_MS,
  MAX_CLOCK_SKEW_MS,
  answerTrust,
  onlyNoContractCode,
  signatureCheck
};
