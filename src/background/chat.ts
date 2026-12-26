import { cardsFromPatchFiles } from "../lib/chat-diff";
import { buildChatSystemPrompt, historyToChatMessages } from "../lib/chat-prompt";
import {
  formatContextReport,
  formatPatchReport,
  parseSlashCommand,
  shouldAutoTitle,
  titleFromPrompt,
} from "../lib/chat-slash";
import { ChatStore, chatStore as defaultChatStore } from "../lib/chat-store";
import { McpWorkspace } from "../lib/mcp-tools";
import { VirtualOverlay, type OverlaySnapshot } from "../lib/overlay";
import {
  buildProviderRequest,
  classifyProviderError,
  originPatternFromBaseUrl,
  parseJsonBody,
  resolveApiStyle,
  type ChatMessage,
  type ProviderRequestOptions,
} from "../lib/providers";
import { RepoApi } from "../lib/repo-api";
import { repoCache } from "../lib/repo-cache";
import { resolveRepoContextFromUrl } from "../lib/repo-context";
import {
  anthropicTools,
  appendAnthropicToolRound,
  appendOpenAIToolRound,
  defaultBudget,
  executeToolCalls,
  extractProviderTurn,
  looksLikeUnsupportedTools,
  openaiTools,
} from "../lib/tool-calling";
import { isGithubHost } from "../lib/ghes";
import type {
  ChatEvent,
  ChatMessageRecord,
  ChatThread,
  ChatToolActivity,
  RepoContext,
  SessionFetchResult,
  Settings,
} from "../shared/types";
import { sessionFetchViaTab } from "./github-session";
import { ReviewError } from "./review";

const inflight = new Map<string, AbortController>();

export interface ChatRuntime {
  store?: ChatStore;
  fetchImpl?: typeof fetch;
  sessionFetch?: (url: string, accept?: string) => Promise<SessionFetchResult>;
  tabId?: number;
  onEvent?: (event: ChatEvent) => void;
  skipPermissionCheck?: boolean;
}

function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return `${prefix}_${crypto.randomUUID()}`;
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function emit(runtime: ChatRuntime, event: ChatEvent): void {
  runtime.onEvent?.(event);
  try {
    void chrome.runtime.sendMessage(event).catch(() => undefined);
  } catch {
    // Chat pages may be closed, or chrome may be unavailable in unit tests.
  }
}

function summarizeTool(name: string, args: Record<string, unknown>, output: string, isError: boolean): string {
  const path = typeof args.path === "string" ? args.path : "";
  const pattern = typeof args.pattern === "string" ? args.pattern : "";
  if (isError) return `${name} failed`;
  if (name === "read") return path ? `Read ${path}` : "Read a file";
  if (name === "write") return path ? `Wrote virtual patch for ${path}` : "Saved a virtual patch";
  if (name === "glob") return pattern ? `Matched ${pattern}` : "Listed files";
  if (name === "rg") return pattern ? `Searched ${pattern}` : "Searched the repository";
  const first = output.split("\n")[0]?.trim();
  return first ? first.slice(0, 80) : `${name} finished`;
}

async function ensureHostPermission(baseUrl: string, skip: boolean): Promise<void> {
  if (skip) return;
  try {
    const origin = originPatternFromBaseUrl(baseUrl);
    const granted = await chrome.permissions.contains({ origins: [origin] });
    if (!granted) {
      throw new ReviewError({
        code: "permission",
        message: `Grant access to ${origin} from the Mercury AI popup or options page, then try again.`,
      });
    }
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    throw new ReviewError({ code: "permission", message: "The provider Base URL is invalid." });
  }
}

async function postProvider(
  settings: Settings,
  messages: ChatMessage[],
  options: ProviderRequestOptions,
  runtime: ChatRuntime,
  signal: AbortSignal,
): Promise<{ status: number; text: string; payload?: unknown }> {
  if (!settings.apiKey.trim()) {
    throw new ReviewError({ code: "missing_key", message: "Add an API key in the Mercury AI popup or options page." });
  }
  await ensureHostPermission(settings.baseUrl, Boolean(runtime.skipPermissionCheck));
  const request = buildProviderRequest(settings, messages, { ...options, jsonMode: false, maxTokens: 4096 });
  const fetchImpl = runtime.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal,
    });
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    throw new ReviewError(classifyProviderError(undefined, "", error instanceof Error ? error.message : "request failed"));
  }
  const text = await response.text();
  if (!response.ok) return { status: response.status, text };
  try {
    return { status: response.status, text, payload: parseJsonBody(text) };
  } catch (error) {
    throw new ReviewError({
      code: "malformed",
      message: error instanceof Error ? error.message : "The provider returned a malformed response.",
    });
  }
}

function overlayFor(thread: ChatThread): VirtualOverlay {
  const overlay = new VirtualOverlay();
  overlay.restore(thread.overlay as OverlaySnapshot);
  return overlay;
}

function workspaceFor(
  settings: Settings,
  context: RepoContext,
  overlay: VirtualOverlay,
  runtime: ChatRuntime,
): McpWorkspace {
  return new McpWorkspace({
    api: new RepoApi({
      settings,
      sessionFetch: runtime.sessionFetch,
      cache: repoCache,
      fetchImpl: runtime.fetchImpl,
    }),
    cache: repoCache,
    overlay,
    context,
  });
}

function toolsFor(settings: Settings, workspace: McpWorkspace): unknown[] {
  return resolveApiStyle(settings) === "anthropic" ? anthropicTools(workspace.listTools()) : openaiTools(workspace.listTools());
}

async function persistThread(store: ChatStore, thread: ChatThread, overlay?: VirtualOverlay): Promise<ChatThread> {
  const next = overlay ? { ...thread, overlay: overlay.snapshot() } : thread;
  return store.saveThread(next);
}

export async function detectRepoContextFromBrowser(settings: Settings): Promise<RepoContext | null> {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const active = tabs[0];
    if (active?.url) {
      const host = new URL(active.url).host;
      if (isGithubHost(host, settings.ghesHosts) || isGithubHost(new URL(active.url).hostname, settings.ghesHosts)) {
        return resolveRepoContextFromUrl(active.url);
      }
    }
    const all = await chrome.tabs.query({});
    for (const tab of all) {
      if (!tab.url) continue;
      try {
        const parsed = new URL(tab.url);
        if (isGithubHost(parsed.host, settings.ghesHosts) || isGithubHost(parsed.hostname, settings.ghesHosts)) {
          const context = resolveRepoContextFromUrl(tab.url);
          if (context) return context;
        }
      } catch {
        continue;
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function runPlainChat(
  settings: Settings,
  messages: ChatMessage[],
  runtime: ChatRuntime,
  signal: AbortSignal,
): Promise<string> {
  const result = await postProvider(settings, messages, { jsonMode: false }, runtime, signal);
  if (result.status >= 400) throw new ReviewError(classifyProviderError(result.status, result.text));
  const turn = extractProviderTurn(settings, result.payload);
  return turn.text.trim() || "I could not produce a reply.";
}

async function runToolChat(
  settings: Settings,
  seed: ChatMessage[],
  workspace: McpWorkspace,
  threadId: string,
  runtime: ChatRuntime,
  signal: AbortSignal,
): Promise<{ text: string; activities: ChatToolActivity[]; usedTools: boolean }> {
  const budget = defaultBudget();
  const tools = toolsFor(settings, workspace);
  let messages: unknown[] = seed;
  let toolCalls = 0;
  let text = "";
  const activities: ChatToolActivity[] = [];

  for (let step = 0; step < budget.maxSteps; step += 1) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const result = await postProvider(settings, seed, { jsonMode: false, tools, rawMessages: messages }, runtime, signal);
    if (result.status >= 400) {
      if (step === 0 && (result.status === 400 || looksLikeUnsupportedTools(result.status, result.text))) {
        const fallback = await runPlainChat(settings, seed, runtime, signal);
        return { text: fallback, activities, usedTools: false };
      }
      throw new ReviewError(classifyProviderError(result.status, result.text));
    }

    const turn = extractProviderTurn(settings, result.payload);
    text = turn.text;
    if (turn.toolCalls.length === 0) {
      return { text: text.trim() || "Done.", activities, usedTools: toolCalls > 0 };
    }

    const pending: ChatToolActivity[] = turn.toolCalls.map((call) => ({
      id: call.id,
      name: call.name,
      arguments: call.arguments,
      status: "running",
      summary: `${call.name}…`,
    }));
    for (const activity of pending) {
      activities.push(activity);
      emit(runtime, { type: "CHAT_EVENT", kind: "activity", threadId, activity });
    }

    const executed = await executeToolCalls(workspace, turn.toolCalls, budget.maxToolCalls - toolCalls);
    toolCalls += turn.toolCalls.length;

    for (const item of executed) {
      const activity = activities.find((entry) => entry.id === item.id);
      if (!activity) continue;
      const output = item.result.content.map((part) => part.text).join("\n");
      activity.status = item.result.isError ? "error" : "done";
      activity.output = output.slice(0, 4000);
      activity.summary = summarizeTool(activity.name, activity.arguments, output, Boolean(item.result.isError));
      emit(runtime, { type: "CHAT_EVENT", kind: "activity", threadId, activity: { ...activity } });
    }

    messages =
      resolveApiStyle(settings) === "anthropic"
        ? appendAnthropicToolRound(messages, turn.rawAssistant, executed)
        : appendOpenAIToolRound(messages, turn.rawAssistant, executed);

    if (toolCalls >= budget.maxToolCalls) break;
  }

  if (text.trim()) return { text: text.trim(), activities, usedTools: true };
  const fallback = await runPlainChat(settings, seed, runtime, signal);
  return { text: fallback, activities, usedTools: toolCalls > 0 };
}

export async function runChatTurn(
  settings: Settings,
  threadId: string,
  userText: string,
  runtime: ChatRuntime = {},
  toolsEnabled?: boolean,
): Promise<ChatThread> {
  const store = runtime.store ?? defaultChatStore;
  const thread = await store.getThread(threadId);
  if (!thread) throw new ReviewError({ code: "unknown", message: "That chat thread was not found." });

  const controller = new AbortController();
  inflight.get(threadId)?.abort();
  inflight.set(threadId, controller);

  const userMessage: ChatMessageRecord = {
    id: newId("msg"),
    role: "user",
    content: userText,
    createdAt: Date.now(),
  };
  const titled = shouldAutoTitle(thread) ? titleFromPrompt(userText) : thread.title;
  let next = await persistThread(store, {
    ...thread,
    title: titled,
    messages: [...thread.messages, userMessage],
    toolsEnabled: toolsEnabled ?? thread.toolsEnabled,
  });

  const overlay = overlayFor(next);
  const context = next.context;
  const useTools = Boolean((toolsEnabled ?? next.toolsEnabled) && context?.host && context.owner && context.repo);
  const seed: ChatMessage[] = [
    { role: "system", content: buildChatSystemPrompt(settings, context, useTools) },
    ...historyToChatMessages(next.messages),
  ];

  try {
    let reply: { text: string; activities: ChatToolActivity[] };
    if (useTools && context) {
      const workspace = workspaceFor(settings, context, overlay, runtime);
      reply = await runToolChat(settings, seed, workspace, threadId, runtime, controller.signal);
    } else {
      reply = { text: await runPlainChat(settings, seed, runtime, controller.signal), activities: [] };
    }

    const exported = context ? overlay.exportPatch(context) : null;
    const patches = exported ? cardsFromPatchFiles(exported.files) : [];
    const assistant: ChatMessageRecord = {
      id: newId("msg"),
      role: "assistant",
      content: reply.text,
      createdAt: Date.now(),
      activities: reply.activities,
      patches: patches.length ? patches : undefined,
    };
    next = await persistThread(
      store,
      { ...next, messages: [...next.messages, assistant] },
      overlay,
    );
    emit(runtime, { type: "CHAT_EVENT", kind: "turn_done", threadId, thread: next });
    return next;
  } catch (error) {
    if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      const assistant: ChatMessageRecord = {
        id: newId("msg"),
        role: "assistant",
        content: "Stopped.",
        createdAt: Date.now(),
      };
      next = await persistThread(store, { ...next, messages: [...next.messages, assistant] }, overlay);
      emit(runtime, { type: "CHAT_EVENT", kind: "turn_aborted", threadId, thread: next });
      return next;
    }
    const message = error instanceof ReviewError ? error.info.message : error instanceof Error ? error.message : "Chat failed.";
    const assistant: ChatMessageRecord = {
      id: newId("msg"),
      role: "assistant",
      content: message,
      createdAt: Date.now(),
      error: true,
    };
    next = await persistThread(store, { ...next, messages: [...next.messages, assistant] }, overlay);
    emit(runtime, { type: "CHAT_EVENT", kind: "turn_error", threadId, message });
    throw error instanceof ReviewError ? error : new ReviewError({ code: "unknown", message });
  } finally {
    if (inflight.get(threadId) === controller) inflight.delete(threadId);
  }
}

export function stopChatTurn(threadId: string): boolean {
  const controller = inflight.get(threadId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export async function handleSlashCommand(
  thread: ChatThread,
  text: string,
  store: ChatStore,
): Promise<{ thread: ChatThread; created?: ChatThread; reply: string } | null> {
  const parsed = parseSlashCommand(text);
  if (!parsed) return null;

  if (parsed.command === "/new") {
    const created = await store.createThread({ context: thread.context });
    return { thread, created, reply: "Started a new thread." };
  }

  if (parsed.command === "/clear") {
    const overlay = overlayFor(thread);
    overlay.clear();
    const next = await persistThread(store, { ...thread, messages: [], overlay: {} }, overlay);
    return { thread: next, reply: "Cleared messages and virtual patches." };
  }

  if (parsed.command === "/context") {
    const stats = await repoCache.stats();
    return { thread, reply: formatContextReport(thread.context, stats) };
  }

  const overlay = overlayFor(thread);
  const exported = thread.context ? overlay.exportPatch(thread.context) : null;
  return { thread, reply: formatPatchReport(exported) };
}

export async function clearThreadPatch(thread: ChatThread, store: ChatStore, path?: string): Promise<ChatThread> {
  const overlay = overlayFor(thread);
  if (!path) {
    overlay.clear();
  } else {
    const snapshot = overlay.snapshot();
    for (const files of Object.values(snapshot)) {
      delete files[path];
    }
    overlay.restore(snapshot);
  }
  return persistThread(store, thread, overlay);
}

export async function exportThreadPatch(thread: ChatThread) {
  const overlay = overlayFor(thread);
  if (!thread.context) return null;
  return overlay.exportPatch(thread.context);
}

export async function findGithubTabId(settings: Settings, preferred?: number): Promise<number | undefined> {
  if (preferred) return preferred;
  try {
    const tabs = await chrome.tabs.query({});
    const match = tabs.find((tab) => {
      if (!tab.url || !tab.id) return false;
      try {
        const parsed = new URL(tab.url);
        return isGithubHost(parsed.host, settings.ghesHosts) || isGithubHost(parsed.hostname, settings.ghesHosts);
      } catch {
        return false;
      }
    });
    return match?.id;
  } catch {
    return undefined;
  }
}

export function chatSessionFetch(settings: Settings, tabId?: number) {
  return (url: string, accept?: string) => sessionFetchViaTab(tabId, url, accept, settings.ghesHosts);
}

export async function bootstrapChat(
  settings: Settings,
  store: ChatStore,
  threadId?: string,
): Promise<{
  settings: Settings;
  threads: Awaited<ReturnType<ChatStore["listThreads"]>>;
  thread: ChatThread;
  detectedContext: RepoContext | null;
}> {
  const detectedContext = await detectRepoContextFromBrowser(settings).catch(() => null);
  let thread = threadId ? await store.getThread(threadId) : undefined;
  if (!thread) thread = await store.ensureActiveThread(detectedContext);
  if (threadId) await store.setActiveThreadId(thread.id);
  if (!thread.context && detectedContext) {
    thread = await store.saveThread({ ...thread, context: detectedContext, toolsEnabled: true });
  }
  return {
    settings,
    threads: await store.listThreads(),
    thread,
    detectedContext,
  };
}

