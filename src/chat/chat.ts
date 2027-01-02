import { overlayHasPath, renderPatchCardHtml } from "../lib/chat-diff";
import {
  escapeHtml,
  renderChatBootErrorHtml,
  renderMarkdown,
  renderPlainMessage,
  renderThreadItemHtml,
} from "../lib/chat-markdown";
import { contextBadgeLabel, matchSlashCommands } from "../lib/chat-slash";
import type {
  ChatEvent,
  ChatMessageRecord,
  ChatThread,
  ChatThreadSummary,
  ChatToolActivity,
  RepoContext,
  RuntimeResponse,
  Settings,
} from "../shared/types";

const STARTERS = [
  { label: "Explain this repository", prompt: "Give me a high-level overview of this repository and the main modules." },
  { label: "Find a function", prompt: "Search the codebase for the main entry points and explain how they connect." },
  { label: "Review the current file", prompt: "Read the current file and point out bugs or risky edge cases." },
  { label: "Propose a focused edit", prompt: "Make a small virtual edit that improves naming or fixes an obvious bug, then show the patch." },
];

const transcriptEl = document.querySelector<HTMLElement>("#transcript")!;
const composerEl = document.querySelector<HTMLFormElement>("#composer")!;
const inputEl = document.querySelector<HTMLTextAreaElement>("#composer-input")!;
const sendEl = document.querySelector<HTMLButtonElement>("#send")!;
const toolsEl = document.querySelector<HTMLButtonElement>("#tools-toggle")!;
const pickerEl = document.querySelector<HTMLSelectElement>("#thread-picker")!;
const contextEl = document.querySelector<HTMLButtonElement>("#context-badge")!;
const modelEl = document.querySelector<HTMLButtonElement>("#model-pill")!;
const slashEl = document.querySelector<HTMLElement>("#slash-picker")!;
const sidebarEl = document.querySelector<HTMLElement>("#sidebar")!;
const threadListEl = document.querySelector<HTMLElement>("#thread-list")!;
const contextMenuEl = document.querySelector<HTMLElement>("#context-menu")!;
const toggleSidebarEl = document.querySelector<HTMLButtonElement>("#toggle-sidebar")!;

const params = new URLSearchParams(location.search);
const tabMode = params.get("mode") === "tab";
if (tabMode) document.body.classList.add("mode-tab");

let settings: Settings | null = null;
let threads: ChatThreadSummary[] = [];
let thread: ChatThread | null = null;
let running = false;
let liveActivities: ChatToolActivity[] = [];

async function send<T>(message: unknown): Promise<RuntimeResponse<T>> {
  return chrome.runtime.sendMessage(message) as Promise<RuntimeResponse<T>>;
}

function isWide(): boolean {
  return tabMode || window.innerWidth >= 880;
}

function applyLayout(): void {
  const wide = isWide();
  document.body.classList.toggle("wide", wide);
  sidebarEl.hidden = !wide;
  toggleSidebarEl.hidden = !wide;
}

function autoGrow(): void {
  inputEl.style.height = "auto";
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 160)}px`;
  composerEl.classList.toggle("multiline", inputEl.scrollHeight > 36);
}

function setRunning(next: boolean): void {
  running = next;
  sendEl.textContent = next ? "Stop" : "Send";
  sendEl.classList.toggle("stop", next);
  sendEl.type = next ? "button" : "submit";
}

function currentPatch(path: string) {
  const cards = thread?.messages.flatMap((message) => message.patches ?? []) ?? [];
  return cards.find((card) => card.path === path);
}

async function copyText(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
}

function downloadPatch(filename: string, patch: string): void {
  const blob = new Blob([patch], { type: "text/x-patch" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function renderActivity(activity: ChatToolActivity): string {
  const args = JSON.stringify(activity.arguments, null, 2);
  const output = activity.output ?? "";
  return `<details class="activity"><summary>${escapeHtml(activity.summary)}</summary><pre>${escapeHtml(args)}${output ? `\n\n${escapeHtml(output)}` : ""}</pre></details>`;
}

function renderMessage(message: ChatMessageRecord, previous?: ChatMessageRecord): HTMLElement {
  const row = document.createElement("div");
  row.className = `row ${message.role}${previous?.role === message.role ? " joined" : ""}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.innerHTML = message.role === "user" ? renderPlainMessage(message.content) : renderMarkdown(message.content);
  row.appendChild(bubble);

  if (message.activities?.length) {
    const stack = document.createElement("div");
    stack.className = "activity-stack";
    stack.innerHTML = message.activities.map(renderActivity).join("");
    row.appendChild(stack);
  }
  if (message.patches?.length) {
    for (const card of message.patches) {
      const wrap = document.createElement("div");
      wrap.innerHTML = renderPatchCardHtml(card, { cleared: !overlayHasPath(thread?.overlay, card.path) });
      row.appendChild(wrap.firstElementChild!);
    }
  }
  return row;
}

function renderEmpty(): void {
  transcriptEl.innerHTML = `
    <div class="empty">
      <h2>Ask Mercury about this codebase</h2>
      <p>Ask questions, search files, or request a local virtual edit. GitHub is never changed until you copy a patch yourself.</p>
      <div class="chips">
        ${STARTERS.map((item) => `<button type="button" class="chip" data-prompt="${escapeHtml(item.prompt)}">${escapeHtml(item.label)}</button>`).join("")}
      </div>
    </div>
  `;
}

function renderTranscript(): void {
  if (!thread || thread.messages.length === 0) {
    renderEmpty();
    if (liveActivities.length) appendLiveActivities();
    return;
  }
  transcriptEl.innerHTML = "";
  thread.messages.forEach((message, index) => {
    transcriptEl.appendChild(renderMessage(message, thread?.messages[index - 1]));
  });
  if (liveActivities.length) appendLiveActivities();
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

function appendLiveActivities(): void {
  const stack = document.createElement("div");
  stack.className = "activity-stack";
  stack.id = "live-activities";
  stack.innerHTML = liveActivities.map(renderActivity).join("");
  transcriptEl.appendChild(stack);
}

function renderThreads(): void {
  pickerEl.innerHTML = "";
  threadListEl.innerHTML = "";
  for (const item of threads) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.title;
    pickerEl.appendChild(option);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `thread-item${item.id === thread?.id ? " active" : ""}`;
    button.dataset.threadId = item.id;
    button.innerHTML = renderThreadItemHtml(item.title, contextBadgeLabel(item.context));
    threadListEl.appendChild(button);
  }
  if (thread) pickerEl.value = thread.id;
}

function renderHeader(): void {
  contextEl.textContent = contextBadgeLabel(thread?.context);
  contextEl.title = thread?.context
    ? `${thread.context.host} · ${contextBadgeLabel(thread.context)}`
    : "No repository context";
  if (!settings?.apiKey) {
    modelEl.textContent = "Configure model";
  } else {
    modelEl.textContent = `${settings.provider} · ${settings.model}`;
  }
  const toolsOn = Boolean(thread?.toolsEnabled && thread.context);
  toolsEl.setAttribute("aria-pressed", toolsOn ? "true" : "false");
  toolsEl.textContent = toolsOn ? "MCP tools on" : "MCP tools off";
}

function renderAll(): void {
  renderHeader();
  renderThreads();
  renderTranscript();
}

async function refreshBootstrap(threadId?: string): Promise<void> {
  const response = await send<{
    settings: Settings;
    threads: ChatThreadSummary[];
    thread: ChatThread;
  }>({ type: "CHAT_BOOTSTRAP", payload: { threadId: threadId ?? params.get("thread") ?? undefined } });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Could not load chat.");
  settings = response.data.settings;
  threads = response.data.threads;
  thread = response.data.thread;
  renderAll();
}

function updateSlashPicker(): void {
  const matches = matchSlashCommands(inputEl.value);
  if (matches.length === 0) {
    slashEl.hidden = true;
    slashEl.innerHTML = "";
    return;
  }
  slashEl.hidden = false;
  slashEl.innerHTML = matches
    .map((item) => `<button type="button" data-slash="${escapeHtml(item.name)}"><strong>${escapeHtml(item.name)}</strong> ${escapeHtml(item.description)}</button>`)
    .join("");
}

async function submit(text: string): Promise<void> {
  if (!thread || !text.trim() || running) return;
  const value = text.trim();
  inputEl.value = "";
  autoGrow();
  slashEl.hidden = true;
  liveActivities = [];
  setRunning(true);
  try {
    const response = await send<{ thread: ChatThread; threads: ChatThreadSummary[] }>({
      type: "CHAT_SEND",
      payload: { threadId: thread.id, text: value, toolsEnabled: thread.toolsEnabled },
    });
    if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Chat failed.");
    thread = response.data.thread;
    threads = response.data.threads;
    liveActivities = [];
    renderAll();
  } catch (error) {
    if (thread) {
      thread = {
        ...thread,
        messages: [
          ...thread.messages,
          {
            id: `err_${Date.now()}`,
            role: "assistant",
            content: error instanceof Error ? error.message : "Chat failed.",
            createdAt: Date.now(),
            error: true,
          },
        ],
      };
      renderTranscript();
    }
  } finally {
    setRunning(false);
    inputEl.focus();
  }
}

composerEl.addEventListener("submit", (event) => {
  event.preventDefault();
  void submit(inputEl.value);
});

sendEl.addEventListener("click", (event) => {
  if (!running || !thread) return;
  event.preventDefault();
  void send({ type: "CHAT_STOP", payload: { threadId: thread.id } });
});

inputEl.addEventListener("input", () => {
  autoGrow();
  updateSlashPicker();
});

inputEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void submit(inputEl.value);
  }
});

slashEl.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-slash]");
  if (!button?.dataset.slash) return;
  inputEl.value = `${button.dataset.slash} `;
  slashEl.hidden = true;
  inputEl.focus();
});

document.querySelector("#new-thread")?.addEventListener("click", () => {
  void send<{ thread: ChatThread; threads: ChatThreadSummary[] }>({
    type: "CHAT_CREATE_THREAD",
    payload: { context: thread?.context ?? null },
  }).then((response) => {
    if (!response.ok || !response.data) return;
    thread = response.data.thread;
    threads = response.data.threads;
    renderAll();
  });
});

document.querySelector("#sidebar-new")?.addEventListener("click", () => {
  document.querySelector<HTMLButtonElement>("#new-thread")?.click();
});

pickerEl.addEventListener("change", () => {
  void send<{ thread: ChatThread; threads: ChatThreadSummary[] }>({
    type: "CHAT_SWITCH_THREAD",
    payload: { threadId: pickerEl.value },
  }).then((response) => {
    if (!response.ok || !response.data) return;
    thread = response.data.thread;
    threads = response.data.threads;
    renderAll();
  });
});

threadListEl.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-thread-id]");
  if (!button?.dataset.threadId) return;
  pickerEl.value = button.dataset.threadId;
  pickerEl.dispatchEvent(new Event("change"));
});

contextEl.addEventListener("click", () => {
  contextMenuEl.hidden = !contextMenuEl.hidden;
});

contextMenuEl.addEventListener("click", (event) => {
  const action = (event.target as HTMLElement).dataset.contextAction;
  contextMenuEl.hidden = true;
  if (!thread || !action) return;
  void (async () => {
    if (action === "detach") {
      const response = await send<ChatThread>({ type: "CHAT_SET_CONTEXT", payload: { threadId: thread!.id, context: null } });
      if (response.ok && response.data) thread = response.data;
    } else {
      const detected = await send<RepoContext | null>({ type: "CHAT_DETECT_CONTEXT" });
      if (detected.ok) {
        const response = await send<ChatThread>({
          type: "CHAT_SET_CONTEXT",
          payload: { threadId: thread!.id, context: detected.data ?? null },
        });
        if (response.ok && response.data) thread = response.data;
      }
    }
    renderAll();
  })();
});

modelEl.addEventListener("click", () => {
  if (!settings?.apiKey) void chrome.runtime.openOptionsPage();
});

toolsEl.addEventListener("click", () => {
  if (!thread) return;
  const next = !(thread.toolsEnabled && thread.context);
  void send<ChatThread>({ type: "CHAT_SET_TOOLS", payload: { threadId: thread.id, toolsEnabled: next } }).then((response) => {
    if (response.ok && response.data) {
      thread = response.data;
      renderHeader();
    }
  });
});

document.querySelector("#open-tab")?.addEventListener("click", () => {
  const id = thread?.id ? `&thread=${encodeURIComponent(thread.id)}` : "";
  void chrome.tabs.create({ url: chrome.runtime.getURL(`chat.html?mode=tab${id}`) });
});

toggleSidebarEl.addEventListener("click", () => {
  sidebarEl.hidden = !sidebarEl.hidden;
});

transcriptEl.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const chip = target.closest<HTMLButtonElement>("[data-prompt]");
  if (chip?.dataset.prompt) {
    inputEl.value = chip.dataset.prompt;
    autoGrow();
    inputEl.focus();
    return;
  }
  const copy = target.closest<HTMLButtonElement>(".md-copy");
  if (copy?.dataset.copy) {
    void copyText(copy.dataset.copy);
    copy.textContent = "Copied";
    return;
  }
  const action = target.closest<HTMLButtonElement>("[data-patch-action]");
  if (!action || !thread) return;
  const path = action.dataset.path ?? "";
  const card = currentPatch(path);
  if (action.dataset.patchAction === "copy" && card) void copyText(card.patch);
  if (action.dataset.patchAction === "suggestion" && card?.suggestion) void copyText(card.suggestion);
  if (action.dataset.patchAction === "export" && card) downloadPatch(`${path.replace(/\//g, "-")}.patch`, card.patch);
  if (action.dataset.patchAction === "undo") {
    if (action.disabled) return;
    void send<ChatThread>({ type: "CHAT_CLEAR_PATCH", payload: { threadId: thread.id, path } }).then((response) => {
      if (response.ok && response.data) {
        thread = response.data;
        renderTranscript();
      }
    });
  }
});

chrome.runtime.onMessage.addListener((message: ChatEvent) => {
  if (!message || message.type !== "CHAT_EVENT" || !thread || message.threadId !== thread.id) return;
  if (message.kind === "activity") {
    const index = liveActivities.findIndex((item) => item.id === message.activity.id);
    if (index >= 0) liveActivities[index] = message.activity;
    else liveActivities.push(message.activity);
    renderTranscript();
  }
  if (message.kind === "turn_done" || message.kind === "turn_aborted") {
    thread = message.thread;
    liveActivities = [];
    setRunning(false);
    renderAll();
  }
  if (message.kind === "turn_error") {
    liveActivities = [];
    setRunning(false);
  }
});

window.addEventListener("resize", applyLayout);
document.addEventListener("click", (event) => {
  if (!(event.target as HTMLElement).closest("#context-badge, #context-menu")) contextMenuEl.hidden = true;
});

applyLayout();
autoGrow();
void refreshBootstrap().catch((error: unknown) => {
  transcriptEl.innerHTML = renderChatBootErrorHtml(error instanceof Error ? error.message : "Unknown error");
});
