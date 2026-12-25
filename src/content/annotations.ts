import { insertionAnchor } from "../lib/line-map";
import type { Finding } from "../shared/types";
import { detectTheme } from "./theme";

const ANNOTATION_CSS = `
:host { all: initial; }
.card {
  font: 12.5px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  border: 1px solid var(--line);
  border-left: 3px solid var(--accent);
  border-radius: 8px;
  background: var(--bg);
  color: var(--fg);
  padding: 8px 10px;
}
.card[data-theme="dark"] {
  --bg: #161b22;
  --fg: #e6edf3;
  --muted: #8b949e;
  --line: #30363d;
  --accent: #d29922;
  --code: #0d1117;
}
.card[data-theme="light"] {
  --bg: #fff8c5;
  --fg: #1f2328;
  --muted: #656d76;
  --line: #d4a72c55;
  --accent: #9a6700;
  --code: #ffffff;
}
.top { display: flex; align-items: center; gap: 8px; }
.tag {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--accent);
}
.title { font-weight: 600; flex: 1; }
.muted { color: var(--muted); }
.body { margin-top: 6px; }
.suggestion { margin-top: 6px; }
pre {
  margin: 6px 0 0;
  padding: 8px;
  overflow: auto;
  border-radius: 6px;
  background: var(--code);
  border: 1px solid var(--line);
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: pre-wrap;
}
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
button {
  appearance: none;
  border: 1px solid var(--line);
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 3px 7px;
  font: inherit;
  cursor: pointer;
}
.card.collapsed .body, .card.collapsed .suggestion, .card.collapsed pre { display: none; }
.top { cursor: pointer; }
.header-actions { display: flex; gap: 6px; }
`;

export interface RenderedFinding {
  finding: Finding;
  host: HTMLElement;
  focus: () => void;
  dismiss: () => void;
}

function suggestionMarkdown(finding: Finding): string {
  if (!finding.suggestedCode) {
    return finding.suggestion || finding.explanation;
  }
  return ["```suggestion", finding.suggestedCode.replace(/\n$/, ""), "```"].join("\n");
}

async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

function tryPrefillGithubComment(lineElement: HTMLElement, markdown: string): boolean {
  const row = lineElement.closest("tr") ?? lineElement;
  const button =
    row.querySelector<HTMLElement>(".js-add-line-comment, .add-line-comment, [aria-label*='comment' i], [data-testid='add-line-comment']") ??
    lineElement.querySelector<HTMLElement>(".js-add-line-comment");
  if (!button) return false;
  button.click();
  window.setTimeout(() => {
    const textarea = document.querySelector<HTMLTextAreaElement>(
      "textarea.js-comment-field, textarea[name='comment[body]'], textarea[placeholder*='comment' i]",
    );
    if (!textarea) return;
    textarea.focus();
    textarea.value = markdown;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }, 250);
  return true;
}

export function renderFinding(
  finding: Finding,
  lineElement: HTMLElement,
  options: { isDiff: boolean; onDismiss: (id: string) => void },
): RenderedFinding {
  const host = document.createElement(lineElement.closest("tr") ? "tr" : "div");
  host.className = lineElement.closest("tr") ? "nit-ai-row" : "nit-ai-host";
  host.dataset.nitAiId = finding.id;

  const mount = document.createElement(lineElement.closest("tr") ? "td" : "div");
  if (mount instanceof HTMLTableCellElement) {
    const colSpan = lineElement.closest("tr")?.children.length ?? 4;
    mount.colSpan = Math.max(colSpan, 2);
  } else {
    mount.className = "nit-ai-host";
  }

  const shadowHost = document.createElement("div");
  const shadow = shadowHost.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = ANNOTATION_CSS;
  const card = document.createElement("div");
  card.className = "card";
  card.tabIndex = 0;
  card.dataset.theme = detectTheme();

  const range = finding.endLine && finding.endLine !== finding.line ? `${finding.line}–${finding.endLine}` : `${finding.line}`;
  card.innerHTML = `
    <div class="top">
      <span class="tag">${escapeHtml(finding.severity)}</span>
      <span class="title">${escapeHtml(finding.title)}</span>
      <span class="muted">L${escapeHtml(range)}</span>
      <span class="header-actions"></span>
    </div>
    <div class="body">${escapeHtml(finding.explanation)}</div>
    ${finding.suggestion ? `<div class="suggestion"><strong>Suggestion.</strong> ${escapeHtml(finding.suggestion)}</div>` : ""}
    ${finding.suggestedCode ? `<pre>${escapeHtml(finding.suggestedCode)}</pre>` : ""}
    <div class="actions"></div>
  `;

  const actions = card.querySelector(".actions")!;
  const addButton = (label: string, onClick: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    actions.appendChild(button);
  };

  if (finding.suggestedCode) {
    addButton("Copy code", () => {
      void copyText(finding.suggestedCode ?? "");
    });
  }
  if (options.isDiff && finding.suggestedCode) {
    addButton("Copy GitHub suggestion", () => {
      void copyText(suggestionMarkdown(finding));
    });
    addButton("Prefill suggestion", () => {
      const markdown = suggestionMarkdown(finding);
      void copyText(markdown);
      tryPrefillGithubComment(lineElement, markdown);
    });
  }
  const headerActions = card.querySelector(".header-actions")!;
  const collapseButton = document.createElement("button");
  collapseButton.type = "button";
  collapseButton.className = "collapse-toggle";
  collapseButton.textContent = "Collapse";
  const dismissButton = document.createElement("button");
  dismissButton.type = "button";
  dismissButton.className = "dismiss-toggle";
  dismissButton.textContent = "Dismiss";

  const setCollapsed = (collapsed: boolean) => {
    card.classList.toggle("collapsed", collapsed);
    collapseButton.textContent = collapsed ? "Expand" : "Collapse";
    const spacer = document.querySelector<HTMLElement>(`.nit-ai-gutter-spacer[data-nit-ai-id="${finding.id}"]`);
    if (spacer) spacer.style.height = `${Math.max(host.getBoundingClientRect().height, collapsed ? 36 : 72)}px`;
  };

  const dismiss = () => {
    host.remove();
    document.querySelectorAll(`.nit-ai-gutter-spacer[data-nit-ai-id="${finding.id}"]`).forEach((node) => node.remove());
    options.onDismiss(finding.id);
  };

  collapseButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setCollapsed(!card.classList.contains("collapsed"));
  });
  dismissButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  });
  card.querySelector(".top")?.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button")) return;
    setCollapsed(!card.classList.contains("collapsed"));
  });
  headerActions.append(collapseButton, dismissButton);

  shadow.append(style, card);
  mount.appendChild(shadowHost);
  host.appendChild(mount);

  const { parent, after } = insertionAnchor(lineElement);
  after.after(host);
  if (host.parentElement !== parent && after.parentElement) {
    after.parentElement.insertBefore(host, after.nextSibling);
  }

  const gutter = document.querySelector(`.react-line-number[data-line-number="${finding.line}"]`);
  if (gutter instanceof HTMLElement) {
    const spacer = document.createElement("div");
    spacer.className = "nit-ai-gutter-spacer";
    spacer.dataset.nitAiId = finding.id;
    spacer.style.height = `${Math.max(host.getBoundingClientRect().height, 72)}px`;
    gutter.after(spacer);
  }

  return {
    finding,
    host,
    focus: () => {
      card.focus();
      host.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    dismiss,
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function findingAlreadyMounted(id: string, root: ParentNode = document): boolean {
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/"/g, '\\"');
  return Boolean(root.querySelector(`[data-nit-ai-id="${escaped}"]`));
}

export function refreshAnnotationThemes(theme: "light" | "dark", root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>(".nit-ai-row, .nit-ai-host[data-nit-ai-id]").forEach((host) => {
    const nodes = [host, ...host.querySelectorAll("*")];
    for (const node of nodes) {
      const card = (node as HTMLElement).shadowRoot?.querySelector<HTMLElement>(".card");
      if (card) card.dataset.theme = theme;
    }
  });
}

export function clearAnnotations(root: ParentNode = document): void {
  root.querySelectorAll(".nit-ai-row, .nit-ai-host[data-nit-ai-id], .nit-ai-gutter-spacer").forEach((node) => node.remove());
}
