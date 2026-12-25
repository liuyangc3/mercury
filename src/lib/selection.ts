import { findFileContainers, type FileView } from "./line-map";

export interface SelectionRange {
  file: FileView;
  startLine: number;
  endLine: number;
}

const BLOB_TEXTAREA_SELECTOR = "#read-only-cursor-text-area, textarea[aria-label='file content']";

let rememberedBlobSelection: { start: number; end: number } | null = null;

export function blobTextarea(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>(BLOB_TEXTAREA_SELECTOR);
}

export function isBlobTextarea(target: EventTarget | null): boolean {
  return target instanceof HTMLTextAreaElement && (target.id === "read-only-cursor-text-area" || target.getAttribute("aria-label") === "file content");
}

export function offsetsToLineRange(value: string, start: number, end: number): { startLine: number; endLine: number } {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(value.length, Math.max(start, end));
  const startLine = value.slice(0, from).split("\n").length;
  const selected = value.slice(from, to);
  const trimmed = selected.endsWith("\n") ? selected.slice(0, -1) : selected;
  const endLine = trimmed.length === 0 ? startLine : startLine + trimmed.split("\n").length - 1;
  return { startLine, endLine: Math.max(startLine, endLine) };
}

export function rememberBlobTextareaSelection(textarea = blobTextarea()): void {
  if (!textarea) return;
  if (textarea.selectionStart !== textarea.selectionEnd) {
    rememberedBlobSelection = { start: textarea.selectionStart, end: textarea.selectionEnd };
  }
}

export function clearRememberedBlobSelection(): void {
  rememberedBlobSelection = null;
}

export function readBlobTextareaSelection(): SelectionRange | null {
  const textarea = blobTextarea();
  if (!textarea) return null;

  let start = textarea.selectionStart ?? 0;
  let end = textarea.selectionEnd ?? 0;
  if (start === end && rememberedBlobSelection) {
    start = rememberedBlobSelection.start;
    end = rememberedBlobSelection.end;
  }
  if (start === end) return null;

  const file = findFileContainers(document).find((item) => item.kind === "blob") ?? findFileContainers(document)[0];
  if (!file) return null;
  const range = offsetsToLineRange(textarea.value, start, end);
  return { file, ...range };
}

export function currentSelectionRange(): SelectionRange | null {
  const blobRange = readBlobTextareaSelection();
  if (blobRange) return blobRange;

  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const node = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
  if (!node) return null;
  const files = findFileContainers(document);
  const file = files.find((item) => item.root.contains(node));
  if (!file) return null;

  const selectedText = selection.toString();
  if (!selectedText.trim()) return null;

  const lines = [...file.root.querySelectorAll<HTMLElement>("[id^='LC'], tr, .react-code-line, .react-file-line")];
  const selected = lines.filter((line) => selection.containsNode(line, true));
  const numbers = selected
    .map((line) => {
      const idMatch = line.id.match(/^LC(\d+)$/);
      if (idMatch) return Number(idMatch[1]);
      const data = line.getAttribute("data-line-number") || line.querySelector("[data-line-number]")?.getAttribute("data-line-number");
      return data ? Number(data) : NaN;
    })
    .filter((line) => Number.isFinite(line) && line > 0);

  if (numbers.length === 0) return null;
  return { file, startLine: Math.min(...numbers), endLine: Math.max(...numbers) };
}

export function shouldIgnoreReviewHotkey(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (isBlobTextarea(target)) return false;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
}
