// SPDX-License-Identifier: MIT
// Unified diff reader (git diff output, or any unified diff). Hunk line counts decide where a hunk
// ends, so a removed SQL comment line ("--- x") is not mistaken for a file header.

function unquote(p) {
  if (!p.startsWith('"')) return p;
  const inner = p.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c !== "\\") {
      for (const b of Buffer.from(c, "utf8")) bytes.push(b);
      continue;
    }
    const n = inner[i + 1];
    if (/[0-7]/.test(n)) {
      bytes.push(parseInt(inner.slice(i + 1, i + 4), 8));
      i += 3;
    } else {
      const map = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
      bytes.push(map[n] ?? n.charCodeAt(0));
      i += 1;
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function stripPrefix(p) {
  const u = unquote(p.trim().replace(/\t.*$/, ""));
  if (u === "/dev/null") return null;
  return u.replace(/^[ab]\//, "");
}

function headerPaths(rest) {
  // "a/x b/x" (no quotes): split in the middle when both halves name the same file
  if (rest.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest);
    return m ? [stripPrefix(m[1]), stripPrefix(m[2])] : [null, null];
  }
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === " ") {
    const a = rest.slice(0, half);
    const b = rest.slice(half + 1);
    if (a.replace(/^a\//, "") === b.replace(/^b\//, "")) return [stripPrefix(a), stripPrefix(b)];
  }
  const m = /^(\S+)\s+(\S+)$/.exec(rest);
  return m ? [stripPrefix(m[1]), stripPrefix(m[2])] : [null, null];
}

/**
 * Returns [{ oldPath, newPath, path, status: "added"|"deleted"|"modified"|"renamed"|"copied",
 *   binary, added: [{line, text}], removed: [{line, text}], context: Map<newLine, text> }].
 */
export function parseUnifiedDiff(text) {
  const lines = String(text).split(/\r?\n/);
  const files = [];
  let cur = null;
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  const start = () => {
    cur = { oldPath: null, newPath: null, path: null, status: "modified", binary: false, added: [], removed: [], context: new Map() };
    files.push(cur);
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (cur && (oldLeft > 0 || newLeft > 0)) {
      const tag = l[0];
      const body = l.slice(1);
      if (tag === "+") {
        cur.added.push({ line: newLine, text: body });
        cur.context.set(newLine, body);
        newLine++;
        newLeft--;
      } else if (tag === "-") {
        cur.removed.push({ line: oldLine, text: body });
        oldLine++;
        oldLeft--;
      } else if (tag === " " || l === "") {
        cur.context.set(newLine, body);
        oldLine++;
        newLine++;
        oldLeft--;
        newLeft--;
      } else if (tag === "\\") {
        // "\ No newline at end of file"
      } else {
        oldLeft = 0;
        newLeft = 0;
        i--; // re-read as a header line
      }
      continue;
    }
    if (l.startsWith("diff --git ")) {
      start();
      const [a, b] = headerPaths(l.slice(11));
      cur.oldPath = a;
      cur.newPath = b;
      continue;
    }
    if (l.startsWith("--- ") && lines[i + 1] && lines[i + 1].startsWith("+++ ")) {
      if (!cur || cur.added.length || cur.removed.length || cur._sawHeader) start();
      cur._sawHeader = true;
      cur.oldPath = stripPrefix(l.slice(4));
      cur.newPath = stripPrefix(lines[i + 1].slice(4));
      if (cur.oldPath === null) cur.status = "added";
      if (cur.newPath === null) cur.status = "deleted";
      i++;
      continue;
    }
    if (!cur) continue;
    let m;
    if ((m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l))) {
      oldLine = Number(m[1]);
      oldLeft = m[2] === undefined ? 1 : Number(m[2]);
      newLine = Number(m[3]);
      newLeft = m[4] === undefined ? 1 : Number(m[4]);
      continue;
    }
    if (l.startsWith("new file mode")) cur.status = "added";
    else if (l.startsWith("deleted file mode")) cur.status = "deleted";
    else if (l.startsWith("rename from ")) {
      cur.status = "renamed";
      cur.oldPath = unquote(l.slice(12));
    } else if (l.startsWith("rename to ")) cur.newPath = unquote(l.slice(10));
    else if (l.startsWith("copy from ")) {
      cur.status = "copied";
      cur.oldPath = unquote(l.slice(10));
    } else if (l.startsWith("copy to ")) cur.newPath = unquote(l.slice(8));
    else if (l.startsWith("Binary files ") || l.startsWith("GIT binary patch")) cur.binary = true;
  }
  for (const f of files) {
    delete f._sawHeader;
    f.path = f.newPath ?? f.oldPath;
  }
  return files;
}
