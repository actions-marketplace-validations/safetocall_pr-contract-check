// ../../src/npm-safetocall/src/_tmp_sign.ts
import { createHash, randomBytes } from "node:crypto";

// ../../src/npm-safetocall/src/verify.ts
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
function canonicalJson(text) {
  return canonical(parseJson(text));
}

// ../../src/npm-safetocall/src/_tmp_sign.ts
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
var P = 2n ** 256n - 2n ** 32n - 977n;
var N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
var G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
var mod = (a, m) => (a % m + m) % m;
function inv(a, m) {
  let [x, y, u, v] = [mod(a, m), m, 1n, 0n];
  while (x > 1n) {
    const q = y / x;
    [x, y, u, v] = [y - q * x, x, v - q * u, u];
  }
  return mod(u, m);
}
function add(a, b) {
  if (!a || !b) return a ?? b;
  if (a[0] === b[0] && a[1] !== b[1]) return null;
  const l = a[0] === b[0] ? mod(3n * a[0] * a[0] * inv(2n * a[1], P), P) : mod((b[1] - a[1]) * inv(b[0] - a[0], P), P);
  const x = mod(l * l - a[0] - b[0], P);
  return [x, mod(l * (a[0] - x) - a[1], P)];
}
function mul(k, q) {
  let r = null;
  for (; k > 0n; k >>= 1n, q = add(q, q)) if (k & 1n) r = add(r, q);
  return r;
}
var rnd = () => BigInt(`0x${randomBytes(32).toString("hex")}`) % (N - 1n) + 1n;
var h32 = (x) => x.toString(16).padStart(64, "0");
var keccak = (b) => Buffer.from(keccak256(b)).toString("hex");
var KEY = rnd();
var Q = mul(KEY, G);
var TEST_SIGNER = `0x${keccak(Buffer.from(h32(Q[0]) + h32(Q[1]), "hex")).slice(24)}`;
function personalSign(text) {
  const body = Buffer.from(text);
  const z = BigInt(`0x${keccak(Buffer.concat([Buffer.from(`Ethereum Signed Message:
${body.length}`), body]))}`);
  const k = rnd();
  const [x, y] = mul(k, G);
  const r = x % N;
  let s = mod(inv(k, N) * (z + r * KEY), N);
  let v = Number(y & 1n);
  if (s > N / 2n) {
    s = N - s;
    v ^= 1;
  }
  return `0x${h32(r)}${h32(s)}${(27 + v).toString(16)}`;
}
function signAnswer(answer, options = {}) {
  const query = answer.query;
  const message = JSON.stringify({
    address: query.address,
    block: null,
    chain_id: query.chain_id,
    response_sha256: `0x${createHash("sha256").update(canonicalJson(JSON.stringify(answer))).digest("hex")}`,
    schema: options.schema === undefined ? "safetocall/v0.2" : options.schema ?? undefined,
    service: "SafeToCall",
    signed_at: new Date(options.signedAt ?? Date.now()).toISOString().replace(/\.\d+Z$/, "Z"),
    verdict: answer.verdict
  });
  return { ...answer, signature: { scheme: "EIP-191 personal_sign", signer: TEST_SIGNER, message, signature: personalSign(message) }, ...options.after ?? {} };
}
export {
  TEST_SIGNER,
  signAnswer
};
