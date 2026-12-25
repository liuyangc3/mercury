import { parseGithubLocation } from "./ghes";
import type { DiffSide } from "../shared/types";

export interface FileView {
  path: string;
  root: HTMLElement;
  kind: "diff" | "blob";
}

export interface CodeLine {
  line: number;
  side: DiffSide;
  text: string;
  element: HTMLElement;
  kind: "add" | "del" | "ctx" | "file";
}

const FILE_SELECTORS = [
  ".file.js-file",
  ".js-file",
  "[data-tagsearch-path]",
  "div[data-testid='file-diff']",
  "div[data-testid='diff-file']",
  "[data-details-container-group='file']",
  "copilot-diff-entry",
  ".react-code-view",
  ".react-code-file-contents",
  ".blobContentWrapper",
  "#repo-content-pjax-container .blob-wrapper",
  "[data-testid='blob-view']",
  ".react-blob-view",
];

function closestFileRoot(element: Element): HTMLElement | null {
  for (const selector of FILE_SELECTORS) {
    const match = element.closest(selector);
    if (match instanceof HTMLElement) return match;
  }
  return element instanceof HTMLElement ? element : null;
}

export function readFilePath(root: HTMLElement): string {
  try {
    const fromUrl = parseGithubLocation(location.href);
    if (fromUrl.kind === "blob" && fromUrl.path) return fromUrl.path;
  } catch {
    // Ignore invalid locations in tests or non-browser environments.
  }
  const candidates = [
    root.getAttribute("data-tagsearch-path"),
    root.getAttribute("data-path"),
    root.querySelector("[data-path]")?.getAttribute("data-path"),
    root.querySelector(".file-header")?.getAttribute("data-path"),
    root.querySelector("[data-testid='file-name']")?.textContent,
    root.querySelector(".file-info a")?.textContent,
    document.querySelector("#blob-path, .final-path")?.textContent,
    document.querySelector("[data-testid='breadcrumbs-filename']")?.textContent,
  ];
  for (const value of candidates) {
    const path = value?.trim().replace(/^\/+/, "");
    if (path) return path.replace(/\s+/g, " ");
  }
  try {
    const fromUrl = parseGithubLocation(location.href).path;
    if (fromUrl) return fromUrl;
  } catch {
    // Ignore invalid locations in tests or non-browser environments.
  }
  return "unknown";
}

export function findFileContainers(root: ParentNode = document): FileView[] {
  const seen = new Set<HTMLElement>();
  const files: FileView[] = [];

  const push = (element: HTMLElement, kind: FileView["kind"]) => {
    if (seen.has(element)) return;
    seen.add(element);
    files.push({ path: readFilePath(element), root: element, kind });
  };

  for (const selector of [
    ".file.js-file",
    ".js-file[data-tagsearch-path]",
    "div.file[data-tagsearch-path]",
    "[data-testid='file-diff']",
    "[data-testid='diff-file']",
    "copilot-diff-entry",
  ]) {
    root.querySelectorAll(selector).forEach((node) => {
      if (node instanceof HTMLElement) push(node, "diff");
    });
  }

  if (files.length === 0) {
    for (const selector of [
      ".react-code-file-contents",
      ".blobContentWrapper",
      "#repo-content-pjax-container .blob-wrapper",
      "table.highlight.blob-wrapper",
      "[data-testid='blob-view']",
      ".react-blob-view",
      ".react-code-view",
    ]) {
      const node = root.querySelector(selector);
      if (node instanceof HTMLElement) {
        const container = closestFileRoot(node) ?? node;
        push(container, "blob");
        break;
      }
    }
  }

  return dedupeNestedFileRoots(files);
}

export function dedupeNestedFileRoots(files: FileView[]): FileView[] {
  return files.filter(
    (file) => !files.some((other) => other.root !== file.root && file.root.contains(other.root)),
  );
}

function lineNumberFromElement(element: Element): number | undefined {
  const data = element.getAttribute("data-line-number");
  if (data && Number.isFinite(Number(data))) return Number(data);

  const id = element.getAttribute("id") ?? "";
  const idMatch = id.match(/^(?:L|R|LC)?(\d+)$/) || id.match(/[LR](\d+)$/);
  if (idMatch) return Number(idMatch[1]);

  const text = element.textContent?.trim() ?? "";
  if (/^\d+$/.test(text)) return Number(text);
  return undefined;
}

function sideFromElement(element: Element, fallback: DiffSide): DiffSide {
  const cls = element.className?.toString() ?? "";
  if (cls.includes("blob-num-deletion") || cls.includes("diff-text-deleted") || element.closest(".blob-code-deletion, .diff-deletion")) {
    return "LEFT";
  }
  if (cls.includes("blob-num-addition") || element.closest(".blob-code-addition, .diff-addition")) {
    return "RIGHT";
  }
  const side = element.getAttribute("data-side") || element.closest("[data-side]")?.getAttribute("data-side");
  if (side === "left" || side === "LEFT" || side === "old") return "LEFT";
  if (side === "right" || side === "RIGHT" || side === "new") return "RIGHT";
  return fallback;
}

function kindFromElement(element: Element): CodeLine["kind"] {
  const host = element.closest("tr, [data-line-number], .blob-code, .react-code-line") ?? element;
  const cls = `${host.className} ${element.className}`;
  if (cls.includes("deletion") || cls.includes("deleted")) return "del";
  if (cls.includes("addition") || cls.includes("added")) return "add";
  if (host.closest(".blob-wrapper, .react-blob-view, [data-testid='blob-view']")) return "file";
  return "ctx";
}

function codeTextFromLine(element: HTMLElement): string {
  const code =
    element.matches(".blob-code, .blob-code-inner, .diff-text, .react-code-text")
      ? element
      : element.querySelector(".blob-code-inner, .blob-code, .diff-text-inner, .diff-text, .react-code-text, [data-code-text]");
  const text = (code?.textContent ?? element.textContent ?? "").replace(/\u00a0/g, " ");
  return text.replace(/^[+-]/, "").replace(/\n$/, "");
}

function collectReactBlobLines(file: FileView): CodeLine[] {
  const lines: CodeLine[] = [];
  const nodes = file.root.querySelectorAll("[id^='LC'], .react-file-line");
  nodes.forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const idMatch = node.id.match(/^LC(\d+)$/);
    const line = idMatch ? Number(idMatch[1]) : Number(node.getAttribute("data-line-number"));
    if (!line) return;
    lines.push({
      line,
      side: "RIGHT",
      text: (node.textContent ?? "").replace(/\u00a0/g, " "),
      element: node,
      kind: "file",
    });
  });
  return lines;
}

export function collectCodeLines(file: FileView): CodeLine[] {
  if (file.kind === "blob") {
    const reactLines = collectReactBlobLines(file);
    if (reactLines.length > 0) return reactLines.sort((a, b) => a.line - b.line);
  }

  const lines: CodeLine[] = [];
  const seen = new Set<string>();

  const numbered = file.root.querySelectorAll(
    "td.blob-num, .js-line-number, td[data-line-number], tr [data-line-number], .react-code-line[data-line-number], [data-testid='diff-line'] [data-line-number], [id^='L'], [id^='R']",
  );

  numbered.forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const line = lineNumberFromElement(node);
    if (!line) return;
    const row = (node.closest("tr, [data-testid='diff-line'], .react-code-line, .blob-line") as HTMLElement | null) ?? node;
    const side = sideFromElement(node, file.kind === "blob" ? "RIGHT" : "RIGHT");
    if (seen.has(`${side}:${line}`)) return;
    seen.add(`${side}:${line}`);
    lines.push({
      line,
      side,
      text: codeTextFromLine(row),
      element: row,
      kind: kindFromElement(node),
    });
  });

  if (lines.length === 0) {
    file.root.querySelectorAll("td.blob-code, .react-code-text").forEach((node, index) => {
      if (!(node instanceof HTMLElement)) return;
      const row = (node.closest("tr") as HTMLElement | null) ?? node;
      lines.push({
        line: index + 1,
        side: "RIGHT",
        text: codeTextFromLine(row),
        element: row,
        kind: file.kind === "blob" ? "file" : "ctx",
      });
    });
  }

  return lines.sort((a, b) => a.line - b.line || a.side.localeCompare(b.side));
}

export function findLineElement(file: FileView, line: number, side: DiffSide = "RIGHT"): HTMLElement | null {
  if (file.kind === "blob") {
    const reactLine = file.root.querySelector(`#LC${line}`);
    if (reactLine instanceof HTMLElement) return reactLine;
  }
  const lines = collectCodeLines(file);
  const exact = lines.find((item) => item.line === line && item.side === side);
  if (exact) return exact.element;
  const anySide = lines.find((item) => item.line === line);
  if (anySide) return anySide.element;

  const selectors = [
    `[data-line-number="${line}"]`,
    `#L${line}`,
    `#R${line}`,
    `#LC${line}`,
    `td.blob-num[data-line-number="${line}"]`,
  ];
  for (const selector of selectors) {
    const match = file.root.querySelector(selector);
    if (match instanceof HTMLElement) {
      return (match.closest("tr, .react-code-line") as HTMLElement | null) ?? match;
    }
  }
  return null;
}

export function insertionAnchor(lineElement: HTMLElement): { parent: HTMLElement; after: HTMLElement } {
  const row = (lineElement.closest("tr") as HTMLElement | null) ?? lineElement;
  const parent = (row.parentElement as HTMLElement | null) ?? lineElement;
  return { parent, after: row };
}

function blobTextareaContent(): string | null {
  const textarea = document.querySelector<HTMLTextAreaElement>(
    "#read-only-cursor-text-area, textarea[aria-label='file content']",
  );
  return textarea?.value ?? null;
}

export function serializeFileForReview(file: FileView, selection?: { startLine: number; endLine: number }): string {
  if (file.kind === "blob") {
    const raw = blobTextareaContent();
    if (raw != null) {
      const numbered = raw.replace(/\r\n/g, "\n").split("\n").map((text, index) => ({
        line: index + 1,
        text,
      }));
      return numbered
        .filter((item) => !selection || (item.line >= selection.startLine && item.line <= selection.endLine))
        .map((item) => `${item.line}| ${item.text}`)
        .join("\n");
    }
  }

  const lines = collectCodeLines(file).filter((item) => {
    if (!selection) return true;
    return item.line >= selection.startLine && item.line <= selection.endLine;
  });

  if (file.kind === "blob") {
    return lines.map((item) => `${item.line}| ${item.text}`).join("\n");
  }

  return lines
    .map((item) => {
      const mark = item.kind === "add" ? "+" : item.kind === "del" ? "-" : " ";
      const side = item.side === "LEFT" ? "L" : "R";
      return `${mark}${side}${item.line}| ${item.text}`;
    })
    .join("\n");
}

export function languageFromPath(path: string): string | undefined {
  const ext = path.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    ts: "TypeScript",
    tsx: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    py: "Python",
    go: "Go",
    rs: "Rust",
    java: "Java",
    rb: "Ruby",
    php: "PHP",
    cs: "C#",
    cpp: "C++",
    c: "C",
    kt: "Kotlin",
    swift: "Swift",
  };
  return ext ? map[ext] : undefined;
}
