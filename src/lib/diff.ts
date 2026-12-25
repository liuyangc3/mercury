export type DiffLineKind = "hunk" | "add" | "del" | "ctx" | "meta";

export interface ParsedDiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

const HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

export function parseUnifiedDiff(patch: string): ParsedDiffLine[] {
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  const parsed: ParsedDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const raw of lines) {
    const hunk = raw.match(HUNK_RE);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      parsed.push({ kind: "hunk", text: raw });
      continue;
    }

    if (!inHunk) {
      parsed.push({ kind: "meta", text: raw });
      continue;
    }

    if (raw.startsWith("\\")) {
      parsed.push({ kind: "meta", text: raw });
      continue;
    }

    if (raw.startsWith("+")) {
      parsed.push({ kind: "add", text: raw.slice(1), newLine });
      newLine += 1;
      continue;
    }

    if (raw.startsWith("-")) {
      parsed.push({ kind: "del", text: raw.slice(1), oldLine });
      oldLine += 1;
      continue;
    }

    const text = raw.startsWith(" ") ? raw.slice(1) : raw;
    parsed.push({ kind: "ctx", text, oldLine, newLine });
    oldLine += 1;
    newLine += 1;
  }

  return parsed;
}

export function formatDiffForReview(path: string, patch: string): string {
  const parsed = parseUnifiedDiff(patch);
  const rendered = parsed
    .map((line) => {
      if (line.kind === "hunk" || line.kind === "meta") return line.text;
      if (line.kind === "add") return `+${line.newLine ?? ""}| ${line.text}`;
      if (line.kind === "del") return `-${line.oldLine ?? ""}| ${line.text}`;
      return ` ${line.newLine ?? ""}| ${line.text}`;
    })
    .join("\n");
  return `File: ${path}\n${rendered}`;
}

export function mapFindingLine(
  parsed: ParsedDiffLine[],
  line: number,
  side: "LEFT" | "RIGHT",
): ParsedDiffLine | undefined {
  return parsed.find((item) => (side === "LEFT" ? item.oldLine === line : item.newLine === line) && item.kind !== "hunk");
}

export function numberFileLines(content: string, startLine = 1): string {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((text, index) => `${startLine + index}| ${text}`)
    .join("\n");
}
