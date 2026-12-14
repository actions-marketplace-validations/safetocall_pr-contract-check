// SPDX-License-Identifier: MIT
// Marks which characters of a file are comments, per language family, so that an address in a
// comment ("// old router: 0x...") is not sent for a check by default.

const C_FAMILY = new Set([
  "js", "mjs", "cjs", "ts", "mts", "cts", "tsx", "jsx", "sol", "go", "rs", "java", "kt", "kts", "swift", "c", "h",
  "cc", "cpp", "hpp", "cs", "scala", "dart", "jsonc", "json5", "zig", "move", "cairo", "groovy", "gradle", "proto",
]);
const HASH_ANYWHERE = new Set(["py", "pyi", "rb", "pl", "r", "vy", "nim", "cr", "ex", "exs"]);
const HASH_AFTER_SPACE = new Set([
  "sh", "bash", "zsh", "fish", "env", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "mk", "make",
  "dockerfile", "tf", "tfvars", "hcl", "nix", "editorconfig", "gitignore", "dotenv",
]);
const SQL = new Set(["sql"]);
const MARKUP = new Set(["html", "htm", "xml", "svg", "vue", "svelte", "astro"]);
const DOCS = new Set(["md", "mdx", "markdown", "rst", "txt", "adoc", "asciidoc", "org", "tex"]);
const JSONISH = new Set(["json", "csv", "tsv", "lock"]);

/** Language family of a path: "c" | "hash" | "hash_space" | "sql" | "markup" | "docs" | "json" | "plain". */
export function familyOf(path) {
  const name = String(path).split("/").pop().toLowerCase();
  if (name === "dockerfile" || name === "makefile") return "hash_space";
  if (name === ".env" || name.startsWith(".env.") || name.endsWith(".env")) return "hash_space";
  const ext = name.includes(".") ? name.split(".").pop() : "";
  if (C_FAMILY.has(ext)) return "c";
  if (HASH_ANYWHERE.has(ext)) return "hash";
  if (HASH_AFTER_SPACE.has(ext)) return "hash_space";
  if (SQL.has(ext)) return "sql";
  if (MARKUP.has(ext)) return "markup";
  if (DOCS.has(ext)) return "docs";
  if (JSONISH.has(ext)) return "json";
  return "plain";
}

/**
 * Comment ranges of a whole file: an array indexed by line number (1-based) of [start, end) column
 * ranges (0-based). Strings are skipped so that "https://..." inside quotes is not a comment.
 */
export function commentMap(text, family) {
  const lines = String(text).split(/\r?\n/);
  const map = new Array(lines.length + 1);
  for (let i = 0; i <= lines.length; i++) map[i] = [];
  if (family === "docs") {
    lines.forEach((l, i) => map[i + 1].push([0, l.length]));
    return map;
  }
  if (family === "json" || family === "plain") return map;

  let inBlock = false; // /* */ or <!-- -->
  let blockEnd = "*/";
  let inString = null; // quote char for strings that can span lines (` and """ / ''')
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineNo = li + 1;
    let i = 0;
    let blockStart = inBlock ? 0 : -1;
    let quote = inString; // multi-line strings carry over; single-line strings reset per line
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf(blockEnd, i);
        if (end === -1) {
          i = line.length;
          break;
        }
        map[lineNo].push([blockStart, end + blockEnd.length]);
        i = end + blockEnd.length;
        inBlock = false;
        blockStart = -1;
        continue;
      }
      if (quote) {
        if (quote.length === 3) {
          const end = line.indexOf(quote, i);
          if (end === -1) {
            i = line.length;
            break;
          }
          i = end + 3;
          quote = null;
          inString = null;
          continue;
        }
        const ch = line[i];
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
          if (inString === "`") inString = null;
        }
        i++;
        continue;
      }
      const ch = line[i];
      const two = line.slice(i, i + 2);
      if (family === "c") {
        if (two === "//") {
          map[lineNo].push([i, line.length]);
          break;
        }
        if (two === "/*") {
          inBlock = true;
          blockEnd = "*/";
          blockStart = i;
          i += 2;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
          quote = ch;
          if (ch === "`") inString = "`";
          i++;
          continue;
        }
      } else if (family === "hash" || family === "hash_space") {
        const three = line.slice(i, i + 3);
        if (family === "hash" && (three === '"""' || three === "'''")) {
          quote = three;
          inString = three;
          i += 3;
          continue;
        }
        if (ch === "#" && (family === "hash" || i === 0 || /\s/.test(line[i - 1]))) {
          map[lineNo].push([i, line.length]);
          break;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          i++;
          continue;
        }
      } else if (family === "sql") {
        if (two === "--") {
          map[lineNo].push([i, line.length]);
          break;
        }
        if (two === "/*") {
          inBlock = true;
          blockEnd = "*/";
          blockStart = i;
          i += 2;
          continue;
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          i++;
          continue;
        }
      } else if (family === "markup") {
        if (line.startsWith("<!--", i)) {
          inBlock = true;
          blockEnd = "-->";
          blockStart = i;
          i += 4;
          continue;
        }
      }
      i++;
    }
    if (inBlock) map[lineNo].push([blockStart, line.length]);
    if (quote && quote.length === 1 && quote !== "`") quote = null; // unterminated single-line string ends at EOL
  }
  return map;
}

export const inRanges = (ranges, col) => Boolean(ranges && ranges.some(([s, e]) => col >= s && col < e));

/** Line-by-line fallback when the whole file is not available: is column `col` of `line` in a comment? */
export function lineCommentAt(line, col, family) {
  if (family === "docs") return true;
  const t = line.trimStart();
  if (family === "c" && (t.startsWith("*") || t.startsWith("/*"))) return true;
  if (family === "markup" && t.startsWith("<!--")) return true;
  return inRanges(commentMap(line, family)[1], col);
}
