// SPDX-License-Identifier: MIT
// From a parsed diff to the list of (chain, address) pairs this pull request adds, plus every
// address it saw and did not send, each with its reason.

import { checksumStatus } from "./keccak.mjs";
import { commentMap, familyOf, inRanges, lineCommentAt } from "./comments.mjs";
import { jsonAddressSites } from "./jsonpos.mjs";
import { chainIdPatterns, hintsFromName, isSupported, knownChainId, resolveHints, SUPPORTED, tokens } from "./chains.mjs";

export const ADDRESS_RE = /(?<![0-9A-Za-z_])0x[0-9a-fA-F]{40}(?![0-9A-Za-z_])/g;
const HAS_ADDRESS = /(?<![0-9A-Za-z_])0x[0-9a-fA-F]{40}(?![0-9A-Za-z_])/;
export const MAX_LINE = 2000;

export const DEFAULT_EXCLUDES = [
  "**/node_modules/**", "**/vendor/**", "**/dist/**", "**/build/**", "**/out/**", "**/artifacts/**", "**/cache/**",
  "**/coverage/**", "**/typechain/**", "**/typechain-types/**", "*.lock", "package-lock.json", "pnpm-lock.yaml",
  "yarn.lock", "*.min.js", "*.map", "*.snap", "**/test/**", "**/tests/**", "**/__tests__/**", "*.test.*", "*.spec.*",
  "*.t.sol", "**/fixtures/**", "**/mocks/**", "**/mock/**",
];

/** Glob to RegExp: `**` any depth, `*` within one segment, `?` one character. No "/" = match the file name. */
export function globToRegExp(glob) {
  const g = String(glob).trim().replace(/^\.\//, "");
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        if (g[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

export function matchesGlob(path, glob) {
  const p = String(path).replace(/\\/g, "/");
  const re = globToRegExp(glob);
  return String(glob).includes("/") ? re.test(p) : re.test(p.split("/").pop());
}

/** Why an address is never sent, from its value alone (zero, precompile range, placeholders). */
export function valueSkipReason(address) {
  const body = address.slice(2).toLowerCase();
  if (/^0{40}$/.test(body)) return "zero address";
  if (BigInt("0x" + body) <= 0xffffn) return "precompile or reserved low address (0x1 ... 0xffff, incl. 0x...dEaD)";
  if (body === "e".repeat(40)) return "native-token placeholder (0xEeee...EEeE), not a contract";
  if (/^(.)\1{39}$/.test(body)) return "placeholder (one digit repeated)";
  return null;
}

function annotationAt(lines, lineNo) {
  const here = lines[lineNo - 1] ?? "";
  const above = lines[lineNo - 2] ?? "";
  for (const text of [here, above]) {
    if (/safetocall-ignore\b/i.test(text)) return { ignore: true };
    const m = /safetocall-chain\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9 _-]{0,40})/i.exec(text);
    if (m) {
      const v = m[1].trim();
      const k = knownChainId(v);
      if (k) return k.supported ? { chain: k.id } : { notSupported: k.name };
      const h = resolveHints(hintsFromName(v));
      if (h.kind === "chain") return { chain: h.id };
      if (h.kind === "not_supported") return { notSupported: h.name };
      return { bad: v };
    }
  }
  return null;
}

const indentOf = (s) => (/^\s*/.exec(s) || [""])[0].replace(/\t/g, "    ").length;
const isBlank = (s) => !s || !s.trim();

/** Key named on a structural line: `base: {`, `"base": {`, `[base]`, `export const BASE = {`, `8453: {`. */
function keyOfLine(s) {
  const t = s.trim();
  let m = /^\[([^\]]+)\]$/.exec(t);
  if (m) return m[1];
  m = /^(?:export\s+)?(?:const|let|var|final|public|static|readonly|\s)*\[?["']?([A-Za-z0-9_$.\- ]+?)["']?\]?\s*(?::[^=]*?)?\s*[:=]\s*(?:[\[{(]|dict\(|new\s+Map|\{\s*$)/.exec(t);
  if (m) return m[1];
  m = /^["']?([A-Za-z0-9_$.\-]+)["']?\s*:\s*$/.exec(t);
  if (m) return m[1];
  return null;
}

/** Parent keys by indentation (YAML, TS/JS objects, Python dicts, JSONC), nearest parent at the start. */
function parentKeys(lines, lineNo, family, path) {
  const keys = [];
  const ext = String(path).toLowerCase().split(".").pop();
  if (ext === "toml" || ext === "ini" || ext === "cfg") {
    for (let i = lineNo - 1; i >= 1; i--) {
      if (lines[i - 1] === null || lines[i - 1] === undefined) break;
      const m = /^\s*\[+([^\]]+)\]+\s*$/.exec(lines[i - 1]);
      if (m) {
        keys.push(...m[1].split(".").reverse());
        break;
      }
    }
    return keys;
  }
  let indent = indentOf(lines[lineNo - 1] ?? "");
  for (let i = lineNo - 1; i >= 1 && keys.length < 6 && indent > 0; i--) {
    const s = lines[i - 1];
    if (s === null || s === undefined) break;
    if (isBlank(s)) continue;
    const ind = indentOf(s);
    if (ind < indent) {
      const k = keyOfLine(s);
      if (k) keys.push(k);
      indent = ind;
    }
  }
  return keys;
}

/** Lines of the same object as `lineNo` (same or deeper indentation, contiguous), for chainId: N siblings. */
function siblingBlock(lines, lineNo) {
  const base = indentOf(lines[lineNo - 1] ?? "");
  const out = [];
  for (let i = lineNo - 1, n = 0; i >= 1 && n < 15; i--, n++) {
    const s = lines[i - 1];
    if (s === undefined || isBlank(s) || indentOf(s) < base) break;
    if (indentOf(s) === base) out.push(s);
  }
  for (let i = lineNo + 1, n = 0; i <= lines.length && n < 15; i++, n++) {
    const s = lines[i - 1];
    if (s === undefined || isBlank(s) || indentOf(s) < base) break;
    if (indentOf(s) === base) out.push(s);
  }
  return out;
}

function fromPatterns(found) {
  const ids = new Set();
  const notSupported = new Set();
  for (const f of found) {
    if (f.supported && f.id !== null) ids.add(f.id);
    else notSupported.add(f.name ?? "an unsupported chain");
  }
  return resolveHints({ ids, notSupported });
}

const DEPLOY_DIRS = /^(deploy|deploys|deployment|deployments|script|scripts|config|configs|configuration|addresses|address|address-book|addressbook|networks?|chains?|broadcast|env|envs|environments?|constants)$/i;

/** Chain hint from a file path: numeric segments (Foundry broadcast/<chainId>/), names in folders or the file name. */
export function pathHint(path) {
  const segs = String(path).replace(/\\/g, "/").split("/");
  const file = segs[segs.length - 1];
  const ext = file.includes(".") ? file.split(".").pop().toLowerCase() : "";
  const ids = new Set();
  const notSupported = new Set();
  let weakMainnet = false;
  for (const seg of segs.slice(0, -1)) {
    const k = knownChainId(seg);
    if (k && /^\d+$/.test(seg)) (k.supported ? ids.add(k.id) : notSupported.add(k.name));
  }
  const deployish = segs.some((s) => DEPLOY_DIRS.test(s)) || /^\.env/.test(file) || ["json", "yaml", "yml", "toml", "env"].includes(ext);
  const allowBase = deployish && ext !== "sol";
  // each folder name and the file name (without extension) on its own: "base/Vault.json" is base + vault
  const parts = [...segs.slice(0, -1), file.replace(/\.[^.]+$/, "")];
  for (const part of parts) {
    const h = hintsFromName(part, { allowBase });
    h.ids.forEach((x) => ids.add(x));
    h.notSupported.forEach((x) => notSupported.add(x));
    weakMainnet = weakMainnet || h.weakMainnet;
  }
  return resolveHints({ ids, notSupported, weakMainnet });
}

function configPathChain(path, rules) {
  for (const r of rules || []) {
    if (r && r.glob && matchesGlob(path, r.glob)) {
      const k = knownChainId(r.chain);
      if (k) return k.supported ? { kind: "chain", id: k.id } : { kind: "not_supported", name: k.name };
      const h = resolveHints(hintsFromName(String(r.chain)));
      return h.kind === "none" ? { kind: "bad", value: r.chain } : h;
    }
  }
  return null;
}

/**
 * Works out the chain of one address occurrence. Returns
 * { chain: number|null, how: string, problem?: string }  (problem set when chain is null).
 */
export function inferChain({ path, lines, lineNo, lineText, jsonSite, config }) {
  const ann = lines ? annotationAt(lines, lineNo) : annotationAt([lineText], 1);
  if (ann?.chain) return { chain: ann.chain, how: "safetocall-chain comment" };
  if (ann?.notSupported) return { chain: null, how: "safetocall-chain comment", problem: `chain not supported by SafeToCall: ${ann.notSupported}` };
  if (ann?.bad) return { chain: null, how: "safetocall-chain comment", problem: `unknown chain in safetocall-chain comment` };

  const scopes = [];
  const rule = configPathChain(path, config.paths);
  if (rule) scopes.push(["config path rule", rule.kind === "bad" ? { kind: "none" } : rule]);
  // explicit chainId / network on the same line, then in the same object
  scopes.push(["chain id on the same line", fromPatterns(chainIdPatterns(lineText.replace(ADDRESS_RE, " ")))]);
  if (jsonSite) {
    const found = [];
    for (const { value } of jsonSite.chainKeys) {
      const k = knownChainId(value);
      if (k) found.push(k);
      else for (const x of chainIdPatterns(`network: "${String(value).replace(/"/g, "")}"`)) found.push(x);
    }
    scopes.push(["chain id key next to it", fromPatterns(found)]);
    // parent keys, nearest at the start: the nearest key that names a chain decides
    let parentDecision = { kind: "none" };
    for (const key of [...jsonSite.path].reverse()) {
      if (/^\[\d+\]$/.test(key)) continue;
      const k = /^\d+$/.test(key) ? knownChainId(key) : null;
      const d = k ? (k.supported ? { kind: "chain", id: k.id } : { kind: "not_supported", name: k.name }) : resolveHints(hintsFromName(key));
      if (d.kind !== "none") {
        parentDecision = { ...d, key };
        break;
      }
    }
    scopes.push([`parent key`, parentDecision]);
  } else if (lines) {
    scopes.push(["chain id in the same object", fromPatterns(siblingBlock(lines, lineNo).flatMap((s) => chainIdPatterns(s.replace(ADDRESS_RE, " "))))]);
    let parentDecision = { kind: "none" };
    for (const key of parentKeys(lines, lineNo, familyOf(path), path)) {
      const k = /^\d+$/.test(key.trim()) ? knownChainId(key.trim()) : null;
      const d = k ? (k.supported ? { kind: "chain", id: k.id } : { kind: "not_supported", name: k.name }) : resolveHints(hintsFromName(key));
      if (d.kind !== "none") {
        parentDecision = { ...d, key };
        break;
      }
    }
    scopes.push(["parent key", parentDecision]);
  }
  scopes.push(["file path", pathHint(path)]);
  // names on the line itself: BASE_ROUTER=0x..., [arbitrum.id]: "0x...", 8453: "0x..."
  const lineNoAddr = lineText.replace(ADDRESS_RE, " ");
  const numKey = /^\s*["']?(\d{1,9})["']?\s*:/.exec(lineNoAddr);
  const nk = numKey ? knownChainId(numKey[1]) : null;
  scopes.push([
    "name on the same line",
    nk ? (nk.supported ? { kind: "chain", id: nk.id } : { kind: "not_supported", name: nk.name }) : resolveHints(hintsFromName(lineNoAddr)),
  ]);

  for (const [how, d] of scopes) {
    const where = d.key ? `${how} "${d.key}"` : how;
    if (d.kind === "chain") return { chain: d.id, how: d.weak ? `${where} ("mainnet" read as Ethereum)` : where };
    if (d.kind === "not_supported") return { chain: null, how: where, problem: `chain not supported by SafeToCall: ${d.name}` };
    if (d.kind === "ambiguous") {
      return { chain: null, how: where, problem: `chain hints disagree (${d.ids.map((i) => SUPPORTED[i] ?? i).join(", ")}): add a safetocall-chain comment or a path rule` };
    }
  }
  if (config.defaultChain && isSupported(config.defaultChain)) return { chain: config.defaultChain, how: "default-chain" };
  return { chain: null, how: "none", problem: "no chain hint: set default-chain, a path rule, or a safetocall-chain comment" };
}

/**
 * Scans parsed diff files. `readFile(path)` returns the file text at the pull request head, or null.
 * Returns { items: [...], removedOnly: [...], stats } where every item is
 * { address, lower, chain, how, file, line, status: "to_check" | "skipped", reason? }.
 */
export function scanDiff(files, { readFile = () => null, config }) {
  const cfg = {
    paths: config.paths || [],
    exclude: [...(config.defaultExcludes === false ? [] : DEFAULT_EXCLUDES), ...(config.exclude || [])],
    include: config.include || [],
    includeComments: Boolean(config.includeComments),
    checkMoved: Boolean(config.checkMoved),
    ignore: new Set((config.ignoreAddresses || []).map((a) => String(a).toLowerCase())),
    defaultChain: config.defaultChain ?? null,
  };
  const removed = new Map(); // lower -> [{file, line}]
  for (const f of files) {
    for (const r of f.removed) {
      for (const m of r.text.matchAll(ADDRESS_RE)) {
        const lower = m[0].toLowerCase();
        if (!removed.has(lower)) removed.set(lower, []);
        removed.get(lower).push({ file: f.oldPath ?? f.path, line: r.line });
      }
    }
  }
  const occurrences = [];
  const stats = { files: files.length, filesExcluded: 0, longLinesSkipped: 0, addedLines: 0 };
  const excludedFiles = [];
  for (const f of files) {
    if (f.binary || f.status === "deleted" || !f.newPath) continue;
    const path = f.newPath;
    const excluded = cfg.include.length ? !cfg.include.some((g) => matchesGlob(path, g)) : false;
    if (excluded || cfg.exclude.some((g) => matchesGlob(path, g))) {
      if (f.added.some((a) => HAS_ADDRESS.test(a.text))) excludedFiles.push(path);
      stats.filesExcluded++;
      continue;
    }
    const family = familyOf(path);
    let full = readFile(path);
    let lines;
    let wholeFile = true;
    if (typeof full === "string") lines = full.split(/\r?\n/);
    else {
      // no file text: rebuild what the diff shows (added + context lines); unknown lines are null
      const max = Math.max(0, ...f.context.keys());
      lines = new Array(max).fill(null);
      for (const [n, t] of f.context) lines[n - 1] = t;
      wholeFile = f.status === "added" && !lines.includes(null);
      full = lines.map((l) => l ?? "").join("\n");
    }
    const cmap = commentMap(full, family);
    const jsonSites = wholeFile && /\.json$/i.test(path) ? jsonAddressSites(full) : null;
    stats.addedLines += f.added.length;
    for (const a of f.added) {
      if (a.text.length > MAX_LINE) {
        if (HAS_ADDRESS.test(a.text)) stats.longLinesSkipped++;
        continue;
      }
      // the file text at head should hold the same line; if it does not (merge result differs), fall back to the diff line
      const useFull = lines[a.line - 1] === a.text;
      const lineText = a.text;
      for (const m of a.text.matchAll(ADDRESS_RE)) {
        const col = m.index;
        const inComment = useFull ? inRanges(cmap[a.line], col) : lineCommentAt(a.text, col, family);
        const jsonSite = useFull && jsonSites ? jsonSites.find((s) => s.line === a.line) ?? null : null;
        occurrences.push({
          address: m[0], lower: m[0].toLowerCase(), file: path, line: a.line, col, inComment, family,
          lineText, lines: useFull ? lines : null, jsonSite,
        });
      }
    }
  }

  const items = [];
  const seen = new Map(); // `${chain}:${lower}` -> item
  for (const o of occurrences) {
    const base = { address: o.address, lower: o.lower, file: o.file, line: o.line };
    const ann = o.lines ? annotationAt(o.lines, o.line) : annotationAt([o.lineText], 1);
    let reason = null;
    if (ann?.ignore) reason = "marked safetocall-ignore";
    else if (cfg.ignore.has(o.lower)) reason = "listed in ignore_addresses";
    else reason = valueSkipReason(o.address);
    if (!reason && o.inComment && !cfg.includeComments) reason = o.family === "docs" ? "in a documentation file" : "in a comment";
    if (!reason) {
      const cs = checksumStatus(o.address);
      if (cs === "invalid") reason = "mixed-case address with a wrong EIP-55 checksum (possible typo)";
    }
    if (!reason && removed.has(o.lower) && !cfg.checkMoved) reason = "unchanged or moved: the same address is also on a removed line";
    let chain = null;
    let how = "";
    if (!reason) {
      const inf = inferChain({ path: o.file, lines: o.lines, lineNo: o.line, lineText: o.lineText, jsonSite: o.jsonSite, config: cfg });
      chain = inf.chain;
      how = inf.how;
      if (chain === null) reason = inf.problem;
    }
    const key = `${chain ?? "-"}:${o.lower}:${reason ?? ""}`;
    if (seen.has(key)) {
      seen.get(key).alsoAt.push(`${o.file}:${o.line}`);
      continue;
    }
    const item = { ...base, chain, how, status: reason ? "skipped" : "to_check", reason: reason ?? null, alsoAt: [] };
    if (reason === "mixed-case address with a wrong EIP-55 checksum (possible typo)") item.badChecksum = true;
    seen.set(key, item);
    items.push(item);
  }
  // an address that is checked from one place needs no "in a comment" row from another
  const checked = new Set(items.filter((i) => i.status === "to_check").map((i) => i.lower));
  const quiet = new Set(["in a comment", "in a documentation file"]);
  const kept = items.filter((i) => !(i.status === "skipped" && quiet.has(i.reason) && checked.has(i.lower)));
  const removedOnly = [];
  for (const [lower, where] of removed) {
    if (!occurrences.some((o) => o.lower === lower)) removedOnly.push({ lower, at: where.map((w) => `${w.file}:${w.line}`) });
  }
  return { items: kept, removedOnly, excludedFiles, stats };
}

export { tokens };
