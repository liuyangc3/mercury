import type { ChatPatchCard } from "../shared/types";
import { diffLines, githubSuggestionBlock, unifiedDiff } from "./unified-diff";
import type { VirtualPatchFile } from "../shared/types";
import { escapeHtml } from "./chat-markdown";

export function patchLineStats(original: string | null, content: string, deleted = false): { added: number; removed: number } {
  const before = original ?? "";
  const after = deleted ? "" : content;
  const lines = diffLines(before, after);
  return {
    added: lines.filter((line) => line.kind === "add").length,
    removed: lines.filter((line) => line.kind === "del").length,
  };
}

export function cardsFromPatchFiles(files: VirtualPatchFile[]): ChatPatchCard[] {
  return files.map((file) => {
    const stats = patchLineStats(file.original, file.content, file.deleted);
    return {
      path: file.path,
      added: stats.added,
      removed: stats.removed,
      patch: unifiedDiff(file.path, file.original ?? "", file.deleted ? "" : file.content),
      suggestion: file.deleted ? undefined : githubSuggestionBlock(file.content),
      deleted: file.deleted,
    };
  });
}

export function renderUnifiedDiffHtml(patch: string): string {
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  return lines
    .map((line) => {
      const escaped = escapeHtml(line);
      if (line.startsWith("+++") || line.startsWith("---")) return `<div class="diff-meta">${escaped}</div>`;
      if (line.startsWith("@@")) return `<div class="diff-hunk">${escaped}</div>`;
      if (line.startsWith("+")) return `<div class="diff-add">${escaped}</div>`;
      if (line.startsWith("-")) return `<div class="diff-del">${escaped}</div>`;
      return `<div class="diff-ctx">${escaped || "&nbsp;"}</div>`;
    })
    .join("");
}

export function renderPatchCardHtml(card: ChatPatchCard): string {
  const suggestion = card.suggestion
    ? `<button type="button" class="patch-action" data-patch-action="suggestion" data-path="${escapeHtml(card.path)}">Copy GitHub suggestion</button>`
    : "";
  return `
    <article class="patch-card" data-path="${escapeHtml(card.path)}">
      <header class="patch-card-head">
        <span class="patch-path">${escapeHtml(card.path)}</span>
        <span class="patch-stats"><span class="add">+${card.added}</span> / <span class="del">-${card.removed}</span></span>
      </header>
      <div class="patch-diff">${renderUnifiedDiffHtml(card.patch)}</div>
      <footer class="patch-card-actions">
        <button type="button" class="patch-action" data-patch-action="copy" data-path="${escapeHtml(card.path)}">Copy patch</button>
        <button type="button" class="patch-action" data-patch-action="export" data-path="${escapeHtml(card.path)}">Export .patch</button>
        ${suggestion}
        <button type="button" class="patch-action" data-patch-action="undo" data-path="${escapeHtml(card.path)}">Undo / Clear patch</button>
      </footer>
    </article>
  `;
}
