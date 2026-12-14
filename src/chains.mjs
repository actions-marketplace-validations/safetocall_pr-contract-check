// SPDX-License-Identifier: MIT
// Chains SafeToCall answers for, and chain hints read from names (keys, paths, comments).

export const SUPPORTED = Object.freeze({
  1: "Ethereum",
  8453: "Base",
  42161: "Arbitrum One",
  10: "Optimism",
  137: "Polygon",
  56: "BNB Smart Chain",
  4663: "Robinhood Chain",
});

export const isSupported = (id) => Object.prototype.hasOwnProperty.call(SUPPORTED, id);
export const chainLabel = (id) => (isSupported(id) ? `${SUPPORTED[id]} (${id})` : `chain ${id}`);

// Chain ids we recognise but SafeToCall does not answer for (reported, never sent).
export const KNOWN_UNSUPPORTED_IDS = Object.freeze({
  11155111: "Sepolia (testnet)",
  17000: "Holesky (testnet)",
  560048: "Hoodi (testnet)",
  5: "Goerli (testnet)",
  84532: "Base Sepolia (testnet)",
  421614: "Arbitrum Sepolia (testnet)",
  11155420: "OP Sepolia (testnet)",
  80002: "Polygon Amoy (testnet)",
  97: "BNB testnet",
  31337: "local dev chain",
  1337: "local dev chain",
  43114: "Avalanche C-Chain",
  100: "Gnosis",
  59144: "Linea",
  324: "ZKsync Era",
  534352: "Scroll",
  81457: "Blast",
  5000: "Mantle",
  42220: "Celo",
  250: "Fantom",
  146: "Sonic",
  130: "Unichain",
  480: "World Chain",
  7777777: "Zora",
  42170: "Arbitrum Nova",
  1101: "Polygon zkEVM",
  80094: "Berachain",
});

// Name tokens. "strong" tokens name one chain. Testnet / local / other-chain tokens make the
// address "not supported" rather than guessing a mainnet.
const NAME_TO_ID = {
  ethereum: 1,
  ethmainnet: 1,
  base: 8453,
  basemainnet: 8453,
  arbitrum: 42161,
  arb: 42161,
  arbitrumone: 42161,
  arb1: 42161,
  optimism: 10,
  opmainnet: 10,
  polygon: 137,
  matic: 137,
  polygonpos: 137,
  bsc: 56,
  bnb: 56,
  bnbchain: 56,
  bnbsmartchain: 56,
  binance: 56,
  robinhood: 4663,
};
const WEAK_MAINNET = new Set(["mainnet", "homestead"]);
const NOT_SUPPORTED_NAMES = {
  sepolia: "a testnet",
  goerli: "a testnet",
  holesky: "a testnet",
  hoodi: "a testnet",
  testnet: "a testnet",
  amoy: "a testnet",
  mumbai: "a testnet",
  chapel: "a testnet",
  fuji: "a testnet",
  devnet: "a dev network",
  localhost: "a local network",
  anvil: "a local network",
  ganache: "a local network",
  avalanche: "Avalanche",
  avax: "Avalanche",
  gnosis: "Gnosis",
  xdai: "Gnosis",
  linea: "Linea",
  zksync: "ZKsync",
  mantle: "Mantle",
  celo: "Celo",
  fantom: "Fantom",
  berachain: "Berachain",
  unichain: "Unichain",
  worldchain: "World Chain",
  zora: "Zora",
  nova: "Arbitrum Nova",
  zkevm: "Polygon zkEVM",
  solana: "Solana (not EVM)",
};
// "base" is also an English word: BASE_URL, baseToken, baseFee ... are not the chain.
const BASE_NOT_CHAIN_NEXT = new Set([
  "url", "urls", "uri", "path", "paths", "dir", "fee", "fees", "token", "tokens", "asset", "assets", "currency",
  "rate", "rates", "unit", "units", "amount", "amounts", "price", "decimals", "name", "names", "class", "model",
  "image", "href", "line", "layer", "branch", "ref", "sha", "commit", "case", "type", "value", "values", "64", "58",
  "32", "16", "10", "api", "domain", "host", "query",
  "uris", "number", "point", "points", "score", "size", "salt", "gas", "reward", "rewards", "apy", "apr", "weight",
]);
const BASE_NOT_CHAIN_PREV = new Set(["data", "code", "knowledge", "user", "code", "fire", "rate", "data"]);

const COMPOUNDS = [
  [/eth(?:ereum)?[-_ .]?mainnet/g, " ethmainnet "],
  [/base[-_ .]?mainnet/g, " basemainnet "],
  [/op(?:timism)?[-_ .]?mainnet/g, " opmainnet "],
  [/arb(?:itrum)?[-_ .]?one/g, " arbitrumone "],
  [/arb(?:itrum)?[-_ .]?nova/g, " nova "],
  [/arb(?:itrum)?[-_ .]?mainnet/g, " arbitrumone "],
  [/polygon[-_ .]?(?:pos|mainnet)/g, " polygonpos "],
  [/polygon[-_ .]?zk[-_ .]?evm/g, " zkevm "],
  [/bnb[-_ .]?smart[-_ .]?chain/g, " bnbsmartchain "],
  [/bsc[-_ .]?mainnet/g, " bsc "],
  [/robinhood[-_ .]?chain/g, " robinhood "],
  [/world[-_ .]?chain/g, " worldchain "],
  [/zk[-_ .]?sync/g, " zksync "],
];

/** Lower-case word tokens of a name, splitting camelCase, snake_case, kebab-case, dots and slashes. */
export function tokens(text) {
  let s = String(text)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
  for (const [re, rep] of COMPOUNDS) s = s.replace(re, rep);
  return s.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Chain hints in a piece of text (a key, a path, a comment).
 * Returns { ids: Set<number>, notSupported: Set<string>, weakMainnet: boolean, words: string[] }.
 * `allowBase` = false ignores the word "base" (used for source-file paths, where base/ is a code folder).
 */
export function hintsFromName(text, { allowBase = true } = {}) {
  const toks = tokens(text);
  const ids = new Set();
  const notSupported = new Set();
  const words = [];
  let weakMainnet = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === "base") {
      if (!allowBase) continue;
      const next = toks[i + 1];
      const prev = toks[i - 1];
      if ((next && BASE_NOT_CHAIN_NEXT.has(next)) || (prev && BASE_NOT_CHAIN_PREV.has(prev))) continue;
    }
    if (Object.prototype.hasOwnProperty.call(NAME_TO_ID, t)) {
      ids.add(NAME_TO_ID[t]);
      words.push(t);
    } else if (Object.prototype.hasOwnProperty.call(NOT_SUPPORTED_NAMES, t)) {
      notSupported.add(NOT_SUPPORTED_NAMES[t]);
      words.push(t);
    } else if (WEAK_MAINNET.has(t)) {
      weakMainnet = true;
    }
  }
  return { ids, notSupported, weakMainnet, words };
}

/** A chain id given as a number or a numeric string, when it is one we know. */
export function knownChainId(value) {
  const n = typeof value === "number" ? value : /^\d{1,9}$/.test(String(value).trim()) ? Number(String(value).trim()) : NaN;
  if (!Number.isInteger(n)) return null;
  if (isSupported(n)) return { id: n, supported: true };
  if (Object.prototype.hasOwnProperty.call(KNOWN_UNSUPPORTED_IDS, n)) return { id: n, supported: false, name: KNOWN_UNSUPPORTED_IDS[n] };
  return null;
}

/** Chain-id patterns in source text: chainId: 8453, "chain_id": 8453, CHAIN_ID=8453, network: "base". */
export function chainIdPatterns(text) {
  const out = [];
  const reId = /\bchain[-_ ]?id["'\s]*[:=]\s*["']?(\d{1,9})\b/gi;
  let m;
  while ((m = reId.exec(text))) {
    const k = knownChainId(m[1]);
    out.push(k ? k : { id: Number(m[1]), supported: false, name: `chain id ${m[1]}` });
  }
  const reName = /\b(?:network|chain|chain[-_ ]?name)["'\s]*[:=]\s*["']([A-Za-z][\w .-]{1,40})["']/gi;
  while ((m = reName.exec(text))) {
    const h = hintsFromName(m[1]);
    for (const id of h.ids) out.push({ id, supported: true });
    for (const n of h.notSupported) out.push({ id: null, supported: false, name: n });
    if (!h.ids.size && !h.notSupported.size && h.weakMainnet) out.push({ id: 1, supported: true });
  }
  return out;
}

/** Turns a list of hints into one decision for a scope: {kind: "chain"|"not_supported"|"ambiguous"|"none", ...}. */
export function resolveHints({ ids = new Set(), notSupported = new Set(), weakMainnet = false }) {
  if (notSupported.size) return { kind: "not_supported", name: [...notSupported].join(", ") };
  if (ids.size > 1) return { kind: "ambiguous", ids: [...ids].sort((a, b) => a - b) };
  if (ids.size === 1) return { kind: "chain", id: [...ids][0] };
  if (weakMainnet) return { kind: "chain", id: 1, weak: true };
  return { kind: "none" };
}
