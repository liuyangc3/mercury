import { findBlobCodeViewControl, isMarkdownPreviewVisible } from "../lib/blob-view";
import { parseGithubLocation } from "../lib/ghes";
import { resolveRepoContextFromUrl } from "../lib/repo-context";
import {
  findFileContainers,
  findLineElement,
  languageFromPath,
  serializeFileForReview,
  type FileView,
} from "../lib/line-map";
import {
  currentSelectionRange,
  rememberBlobTextareaSelection,
  shouldIgnoreReviewHotkey,
} from "../lib/selection";
import type { Finding } from "../shared/types";
import { clearAnnotations, findingAlreadyMounted, refreshAnnotationThemes, renderFinding, type RenderedFinding } from "./annotations";
import { getSettings, getVirtualPatch, reviewFile, sendMessage, sessionFetch } from "./runtime";
import type { RepoContext, VirtualPatchExport } from "../shared/types";
import { applyPageTheme, observeThemeChanges } from "./theme";

const TOOLBAR_ID = "nit-ai-toolbar";
const FILE_BTN_ATTR = "data-nit-ai-file-btn";

let rendered: RenderedFinding[] = [];
let dismissed = new Set<string>();
let analyzing = false;
let lastUrl = location.href;
let scanTimer: number | undefined;
let autoAnalyzedUrl = "";
let latestPatch: VirtualPatchExport | null = null;

function currentRepoContext(): RepoContext | undefined {
  return resolveRepoContextFromUrl(location.href, document) ?? undefined;
}

async function openChat(): Promise<void> {
  const context = currentRepoContext() ?? null;
  try {
    const response = await sendMessage({ type: "OPEN_CHAT", payload: { context } });
    if (!response.ok) throw new Error(response.error?.message ?? "Could not open chat.");
  } catch {
    window.open(chrome.runtime.getURL("chat.html?mode=tab"), "_blank");
  }
}

function isReviewPage(): boolean {
  const info = parseGithubLocation(location.href);
  return info.kind === "pr-files" || info.kind === "blob" || info.kind === "commit";
}

function setStatus(text: string): void {
  const status = document.querySelector(`#${TOOLBAR_ID} .nit-ai-toolbar-status`);
  if (status) status.textContent = text;
}

function visibleFiles(): FileView[] {
  return findFileContainers(document).filter((file) => {
    const rect = file.root.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight + 400;
  });
}

function ensureToolbar(): void {
  if (!isReviewPage()) {
    document.getElementById(TOOLBAR_ID)?.remove();
    return;
  }
  let toolbar = document.getElementById(TOOLBAR_ID);
  if (!toolbar) {
    toolbar = document.createElement("div");
    toolbar.id = TOOLBAR_ID;
    toolbar.className = "nit-ai-toolbar";
    toolbar.innerHTML = `
      <div class="nit-ai-toolbar-title">
        <span>Mercury AI</span>
        <span class="nit-ai-toolbar-status">Ready</span>
      </div>
      <div class="nit-ai-toolbar-actions">
        <button class="nit-ai-btn" data-action="page" type="button">Analyze visible</button>
        <button class="nit-ai-btn" data-action="selection" type="button">Analyze selection</button>
        <button class="nit-ai-btn" data-action="chat" type="button">Chat</button>
        <button class="nit-ai-btn" data-action="clear" type="button">Clear</button>
        <button class="nit-ai-btn" data-action="copy-patch" type="button" hidden>Copy patch</button>
        <button class="nit-ai-btn" data-action="export-patch" type="button" hidden>Export .patch</button>
        <button class="nit-ai-btn" data-action="copy-suggestion" type="button" hidden>Copy suggestion</button>
      </div>
      <label class="nit-ai-toggle">
        <input type="checkbox" data-action="auto" />
        Auto-analyze
      </label>
    `;
    document.body.appendChild(toolbar);
    toolbar.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const action = target.dataset.action;
      if (action === "page") void analyzeFiles(visibleFiles());
      if (action === "selection") void analyzeSelection();
      if (action === "chat") void openChat();
      if (action === "clear") resetFindings();
      if (action === "copy-patch") void copyLatestPatch();
      if (action === "export-patch") exportLatestPatch();
      if (action === "copy-suggestion") void copyLatestSuggestion();
    });
    toolbar.querySelector<HTMLInputElement>("[data-action='auto']")?.addEventListener("change", async (event) => {
      const checked = (event.target as HTMLInputElement).checked;
      await sendMessage({ type: "SAVE_SETTINGS", payload: { autoAnalyze: checked } });
      if (checked) void analyzeFiles(visibleFiles());
    });
  }
  applyPageTheme();
  void getSettings()
    .then((settings) => {
      const box = toolbar?.querySelector<HTMLInputElement>("[data-action='auto']");
      if (box) box.checked = settings.autoAnalyze;
    })
    .catch(() => undefined);
}

function injectFileButtons(): void {
  for (const file of findFileContainers(document)) {
    const header =
      file.root.querySelector<HTMLElement>(
        ".file-header, [data-testid='file-diff-header'], .Box-header, .file-info, .react-blob-header-edit-and-raw-actions",
      ) ??
      document.querySelector<HTMLElement>(".react-blob-header-edit-and-raw-actions, .react-code-view-header-element--wide") ??
      file.root;
    if (header.querySelector(`[${FILE_BTN_ATTR}]`)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "nit-ai-file-btn";
    button.setAttribute(FILE_BTN_ATTR, "true");
    button.dataset.theme = applyPageTheme();
    button.textContent = "Mercury";
    button.title = "Analyze this file with Mercury AI (Alt+Shift+N)";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void analyzeFiles([file]);
    });
    header.appendChild(button);
  }
}

function setPatchButtons(visible: boolean): void {
  document.querySelectorAll<HTMLButtonElement>(`#${TOOLBAR_ID} [data-action='copy-patch'], #${TOOLBAR_ID} [data-action='export-patch'], #${TOOLBAR_ID} [data-action='copy-suggestion']`).forEach((button) => {
    button.hidden = !visible;
  });
}

async function refreshPatch(): Promise<void> {
  const context = currentRepoContext();
  if (!context) {
    latestPatch = null;
    setPatchButtons(false);
    return;
  }
  latestPatch = await getVirtualPatch({
    host: context.host,
    owner: context.owner,
    repo: context.repo,
    ref: context.sha || context.ref,
  });
  setPatchButtons(Boolean(latestPatch?.patch));
}

async function copyLatestPatch(): Promise<void> {
  await refreshPatch();
  if (!latestPatch?.patch) {
    setStatus("No virtual patch yet");
    return;
  }
  await navigator.clipboard.writeText(latestPatch.patch);
  setStatus("Copied virtual patch");
}

async function copyLatestSuggestion(): Promise<void> {
  await refreshPatch();
  const markdown = latestPatch?.suggestions[0]?.markdown;
  if (!markdown) {
    setStatus("No GitHub suggestion yet");
    return;
  }
  await navigator.clipboard.writeText(markdown);
  setStatus("Copied GitHub suggestion");
}

function exportLatestPatch(): void {
  if (!latestPatch?.patch) {
    setStatus("No virtual patch yet");
    return;
  }
  const blob = new Blob([latestPatch.patch], { type: "text/x-patch" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${latestPatch.repo}-${latestPatch.ref}.patch`;
  link.click();
  URL.revokeObjectURL(url);
  setStatus("Exported virtual patch");
}

function resetFindings(): void {
  rendered = [];
  dismissed = new Set();
  clearAnnotations();
  setStatus("Ready");
}

function showFindings(file: FileView, findings: Finding[]): void {
  for (const finding of findings) {
    if (dismissed.has(finding.id)) continue;
    if (rendered.some((item) => item.finding.id === finding.id) || findingAlreadyMounted(finding.id)) continue;
    const line = findLineElement(file, finding.line, finding.side);
    if (!line) continue;
    rendered.push(
      renderFinding(finding, line, {
        isDiff: file.kind === "diff",
        onDismiss: (id) => {
          dismissed.add(id);
          rendered = rendered.filter((item) => item.finding.id !== id);
        },
      }),
    );
  }
}

async function ensureBlobCodeView(): Promise<void> {
  const info = parseGithubLocation(location.href);
  if (info.kind !== "blob") return;
  if (findFileContainers(document).length > 0) return;
  if (!isMarkdownPreviewVisible()) return;
  const codeTab = findBlobCodeViewControl();
  if (!codeTab) return;
  codeTab.click();
  await new Promise((resolve) => window.setTimeout(resolve, 600));
}

async function analyzeFiles(files: FileView[]): Promise<void> {
  await ensureBlobCodeView();
  const targets = files.length > 0 ? files : findFileContainers(document);
  if (analyzing || targets.length === 0) {
    if (targets.length === 0) setStatus("Open the Code view to analyze this file");
    return;
  }
  files = targets;
  analyzing = true;
  setStatus(`Analyzing 0/${files.length}`);
  try {
    let done = 0;
    for (const file of files) {
      const content = serializeFileForReview(file);
      if (!content.trim()) {
        done += 1;
        continue;
      }
      setStatus(`Analyzing ${done + 1}/${files.length}`);
      const result = await reviewFile({
        path: file.path,
        language: languageFromPath(file.path),
        mode: file.kind === "diff" ? "diff" : "file",
        content: `File: ${file.path}\n${content}`,
        repoContext: currentRepoContext(),
      });
      showFindings(file, result.findings);
      if (result.patch?.patch) latestPatch = result.patch;
      done += 1;
    }
    await refreshPatch();
    rendered[0]?.host.scrollIntoView({ block: "center", behavior: "smooth" });
    setStatus(rendered.length ? `${rendered.length} findings` : "No findings");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Review failed");
  } finally {
    analyzing = false;
  }
}

async function analyzeSelection(): Promise<void> {
  rememberBlobTextareaSelection();
  const range = currentSelectionRange();
  if (!range) {
    setStatus("Select code first");
    return;
  }
  analyzing = true;
  setStatus(`Lines ${range.startLine}–${range.endLine}`);
  try {
    const content = serializeFileForReview(range.file, range);
    const result = await reviewFile({
      path: range.file.path,
      language: languageFromPath(range.file.path),
      mode: "selection",
      content: `File: ${range.file.path}\n${content}`,
      startLine: range.startLine,
      endLine: range.endLine,
      repoContext: currentRepoContext(),
    });
    showFindings(range.file, result.findings);
    if (result.patch?.patch) latestPatch = result.patch;
    await refreshPatch();
    rendered[0]?.host.scrollIntoView({ block: "center", behavior: "smooth" });
    setStatus(result.findings.length ? `${result.findings.length} findings` : "No findings");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Review failed");
  } finally {
    analyzing = false;
  }
}

function focusFinding(delta: number): void {
  if (rendered.length === 0) return;
  const active = document.activeElement;
  const index = rendered.findIndex((item) => item.host.contains(active) || item.host === active);
  const next = rendered[(Math.max(index, 0) + delta + rendered.length) % rendered.length];
  next?.focus();
}

function hideSelectionBar(): void {
  document.getElementById("nit-ai-selection-bar")?.remove();
}

function showSelectionBar(): void {
  hideSelectionBar();
  rememberBlobTextareaSelection();
  const range = currentSelectionRange();
  if (!range) return;
  const selection = window.getSelection();
  const textarea = document.querySelector<HTMLTextAreaElement>("#read-only-cursor-text-area");
  const rect =
    selection && selection.rangeCount > 0 && !selection.isCollapsed
      ? selection.getRangeAt(0).getBoundingClientRect()
      : textarea?.getBoundingClientRect();
  if (!rect) return;
  const bar = document.createElement("div");
  bar.id = "nit-ai-selection-bar";
  bar.className = "nit-ai-selection-bar";
  bar.style.top = `${window.scrollY + rect.top - 36}px`;
  bar.style.left = `${window.scrollX + rect.left}px`;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "nit-ai-btn";
  button.textContent = "Ask Mercury";
  button.addEventListener("mousedown", (event) => {
    event.preventDefault();
    hideSelectionBar();
    void analyzeSelection();
  });
  bar.appendChild(button);
  document.body.appendChild(bar);
  applyPageTheme();
}

function onKeydown(event: KeyboardEvent): void {
  if (shouldIgnoreReviewHotkey(event.target)) {
    return;
  }
  if (event.key === "Escape") {
    const current = rendered.find((item) => item.host.contains(document.activeElement));
    current?.dismiss();
    return;
  }
  if (event.altKey && event.key === "]") {
    event.preventDefault();
    focusFinding(1);
  }
  if (event.altKey && event.key === "[") {
    event.preventDefault();
    focusFinding(-1);
  }
  if (event.altKey && event.shiftKey && event.key.toLowerCase() === "n") {
    event.preventDefault();
    const files = findFileContainers(document);
    const focused = files.find((file) => file.root.matches(":hover")) ?? files[0];
    if (focused) void analyzeFiles([focused]);
  }
  if (event.altKey && !event.shiftKey && event.key.toLowerCase() === "i") {
    event.preventDefault();
    void analyzeSelection();
  }
}

function scheduleScan(): void {
  window.clearTimeout(scanTimer);
  scanTimer = window.setTimeout(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      autoAnalyzedUrl = "";
      resetFindings();
    }
    ensureToolbar();
    applyPageTheme();
    refreshAnnotationThemes(applyPageTheme());
    if (isReviewPage()) {
      injectFileButtons();
      void getSettings()
        .then((settings) => {
          if (settings.autoAnalyze && !analyzing && autoAnalyzedUrl !== location.href) {
            autoAnalyzedUrl = location.href;
            void analyzeFiles(visibleFiles());
          }
        })
        .catch(() => undefined);
    }
  }, 200);
}

function boot(): void {
  scheduleScan();
  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  observeThemeChanges(() => {
    const theme = applyPageTheme();
    refreshAnnotationThemes(theme);
  });
  window.addEventListener("popstate", scheduleScan);
  document.addEventListener("turbo:load", scheduleScan);
  document.addEventListener("turbo:render", scheduleScan);
  document.addEventListener("pjax:end", scheduleScan);
  document.addEventListener("keydown", onKeydown, true);
  document.addEventListener("mouseup", () => {
    rememberBlobTextareaSelection();
    window.setTimeout(showSelectionBar, 0);
  });
  document.addEventListener("keyup", () => rememberBlobTextareaSelection());
  document.addEventListener("selectionchange", () => rememberBlobTextareaSelection());
  document.addEventListener("mousedown", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest("#nit-ai-selection-bar")) hideSelectionBar();
  });
  chrome.runtime.onMessage.addListener((message: { type?: string; url?: string; accept?: string }, _sender, sendResponse) => {
    if (message?.type === "ANALYZE_PAGE") {
      void analyzeFiles(visibleFiles());
    }
    if (message?.type === "GITHUB_SESSION_FETCH" && message.url) {
      void sessionFetch(message.url, message.accept).then((result) => sendResponse(result));
      return true;
    }
    return undefined;
  });
}

boot();
