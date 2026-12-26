export interface DiffHunkLine {
  kind: "ctx" | "add" | "del";
  text: string;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function lcsMatrix(a: string[], b: string[]): number[][] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[][] = Array.from({ length: rows }, () => Array<number>(cols).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j] ? (dp[i + 1]![j + 1] ?? 0) + 1 : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
    }
  }
  return dp;
}

export function diffLines(oldText: string, newText: string): DiffHunkLine[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  if (a.length * b.length > 250_000) {
    return [
      ...a.map((text) => ({ kind: "del" as const, text })),
      ...b.map((text) => ({ kind: "add" as const, text })),
    ];
  }

  const dp = lcsMatrix(a, b);
  const out: DiffHunkLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "ctx", text: a[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      out.push({ kind: "del", text: a[i]! });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j]! });
      j += 1;
    }
  }
  while (i < a.length) {
    out.push({ kind: "del", text: a[i]! });
    i += 1;
  }
  while (j < b.length) {
    out.push({ kind: "add", text: b[j]! });
    j += 1;
  }
  return out;
}

export function unifiedDiff(path: string, oldText: string, newText: string, context = 3): string {
  if (oldText === newText) return "";
  const lines = diffLines(oldText, newText);
  const header = [`--- a/${path}`, `+++ b/${path}`];
  const hunks: string[] = [];

  let index = 0;
  let oldLine = 1;
  let newLine = 1;

  while (index < lines.length) {
    while (index < lines.length && lines[index]?.kind === "ctx") {
      oldLine += 1;
      newLine += 1;
      index += 1;
    }
    if (index >= lines.length) break;

    const hunkStart = Math.max(0, index - context);
    const prefixCtx = index - hunkStart;
    let hunkOldStart = oldLine - prefixCtx;
    let hunkNewStart = newLine - prefixCtx;
    if (hunkOldStart < 1) hunkOldStart = 1;
    if (hunkNewStart < 1) hunkNewStart = 1;

    const body: string[] = [];
    let oldCount = 0;
    let newCount = 0;

    for (let p = hunkStart; p < index; p += 1) {
      body.push(` ${lines[p]!.text}`);
      oldCount += 1;
      newCount += 1;
    }

    let trailing = 0;
    while (index < lines.length) {
      const line = lines[index]!;
      if (line.kind === "ctx") {
        if (trailing >= context) {
          const lookAhead = lines.slice(index, index + context + 1);
          if (lookAhead.every((item) => item.kind === "ctx")) break;
        }
        body.push(` ${line.text}`);
        oldCount += 1;
        newCount += 1;
        oldLine += 1;
        newLine += 1;
        trailing += 1;
        index += 1;
        continue;
      }
      trailing = 0;
      if (line.kind === "del") {
        body.push(`-${line.text}`);
        oldCount += 1;
        oldLine += 1;
      } else {
        body.push(`+${line.text}`);
        newCount += 1;
        newLine += 1;
      }
      index += 1;
    }

    hunks.push(`@@ -${hunkOldStart},${oldCount} +${hunkNewStart},${newCount} @@`, ...body);
  }

  if (hunks.length === 0) return "";
  return `${header.join("\n")}\n${hunks.join("\n")}\n`;
}

export function githubSuggestionBlock(suggestedCode: string): string {
  return ["```suggestion", suggestedCode.replace(/\n$/, ""), "```"].join("\n");
}
