import { loadSettings, saveSettings } from "../shared/storage";
import type { ChatThread, RepoContext, RuntimeMessage, RuntimeResponse, Settings } from "../shared/types";
import { sessionOverlay } from "../lib/overlay";
import { repoCache } from "../lib/repo-cache";
import { chatStore } from "../lib/chat-store";
import { parseSlashCommand } from "../lib/chat-slash";
import { sessionFetchViaTab } from "./github-session";
import { registerGhesScripts } from "./ghes-scripts";
import { ReviewError, runReview, testConnection } from "./review";
import {
  bootstrapChat,
  chatSessionFetch,
  clearThreadPatch,
  detectRepoContextFromBrowser,
  exportThreadPatch,
  findGithubTabId,
  handleSlashCommand,
  runChatTurn,
  stopChatTurn,
} from "./chat";

async function syncScripts(): Promise<void> {
  const settings = await loadSettings();
  await registerGhesScripts(settings.ghesHosts);
}

async function configureSidePanel(): Promise<void> {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  } catch {
    // Side panel is unavailable in older Chromium builds.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void syncScripts();
  void configureSidePanel();
});

chrome.runtime.onStartup.addListener(() => {
  void syncScripts();
  void configureSidePanel();
});

chrome.permissions.onAdded.addListener(() => {
  void syncScripts();
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  void handleMessage(message, sender)
    .then((response) => sendResponse(response))
    .catch((error: unknown) => {
      const info =
        error instanceof ReviewError
          ? error.info
          : { code: "unknown", message: error instanceof Error ? error.message : "Unexpected error" };
      sendResponse({ ok: false, error: info } satisfies RuntimeResponse);
    });
  return true;
});

async function openChatSurface(options: {
  tabId?: number;
  windowId?: number;
  threadId?: string;
  preferTab?: boolean;
}): Promise<{ opened: "panel" | "tab" }> {
  const threadQuery = options.threadId ? `&thread=${encodeURIComponent(options.threadId)}` : "";
  const tabUrl = chrome.runtime.getURL(`chat.html?mode=tab${threadQuery}`);
  if (!options.preferTab && chrome.sidePanel?.open) {
    try {
      if (options.tabId) await chrome.sidePanel.open({ tabId: options.tabId });
      else if (options.windowId) await chrome.sidePanel.open({ windowId: options.windowId });
      else {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) await chrome.sidePanel.open({ tabId: tab.id });
        else throw new Error("No window.");
      }
      return { opened: "panel" };
    } catch {
      // Fall through to a full tab.
    }
  }
  await chrome.tabs.create({ url: tabUrl });
  return { opened: "tab" };
}

async function threadPayload(thread: ChatThread): Promise<{ thread: ChatThread; threads: Awaited<ReturnType<typeof chatStore.listThreads>> }> {
  return { thread, threads: await chatStore.listThreads() };
}

async function handleMessage(message: RuntimeMessage, sender: chrome.runtime.MessageSender): Promise<RuntimeResponse> {
  switch (message.type) {
    case "GET_SETTINGS": {
      const settings = await loadSettings();
      return { ok: true, data: settings };
    }
    case "SAVE_SETTINGS": {
      const settings = await saveSettings(message.payload);
      await registerGhesScripts(settings.ghesHosts);
      return { ok: true, data: settings };
    }
    case "REGISTER_GHES": {
      const settings = await saveSettings({ ghesHosts: message.hosts });
      await registerGhesScripts(settings.ghesHosts);
      return { ok: true, data: settings };
    }
    case "TEST_CONNECTION": {
      const settings = await loadSettings();
      const result = await testConnection(settings);
      return { ok: true, data: result };
    }
    case "REVIEW": {
      const settings = await loadSettings();
      const result = await runReview(settings, message.payload, {
        tabId: sender.tab?.id,
        sessionFetch: (url, accept) => sessionFetchViaTab(sender.tab?.id, url, accept, settings.ghesHosts),
      });
      return { ok: true, data: result };
    }
    case "ANALYZE_ACTIVE_TAB": {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        return { ok: false, error: { code: "unknown", message: "No active tab." } };
      }
      await chrome.tabs.sendMessage(tab.id, { type: "ANALYZE_PAGE" });
      return { ok: true };
    }
    case "GET_CACHE_STATS": {
      return { ok: true, data: await repoCache.stats() };
    }
    case "CLEAR_REPO_CACHE": {
      await repoCache.clear();
      return { ok: true, data: await repoCache.stats() };
    }
    case "GET_VIRTUAL_PATCH": {
      const payload = message.payload;
      if (payload?.host && payload.owner && payload.repo) {
        return {
          ok: true,
          data: sessionOverlay.exportPatch({
            host: payload.host,
            owner: payload.owner,
            repo: payload.repo,
            ref: payload.ref,
          }),
        };
      }
      return { ok: true, data: null };
    }
    case "CLEAR_VIRTUAL_PATCH": {
      sessionOverlay.clear(message.payload);
      return { ok: true };
    }
    case "OPEN_CHAT": {
      const settings = await loadSettings();
      let thread = await chatStore.ensureActiveThread(message.payload?.context ?? null);
      if (message.payload?.threadId) {
        const existing = await chatStore.getThread(message.payload.threadId);
        if (existing) {
          thread = existing;
          await chatStore.setActiveThreadId(existing.id);
        }
      }
      if (message.payload?.context) {
        thread = await chatStore.saveThread({
          ...thread,
          context: message.payload.context,
          toolsEnabled: true,
        });
      } else if (!thread.context) {
        const detected = await detectRepoContextFromBrowser(settings);
        if (detected) {
          thread = await chatStore.saveThread({ ...thread, context: detected, toolsEnabled: true });
        }
      }
      const opened = await openChatSurface({
        tabId: sender.tab?.id,
        threadId: thread.id,
        preferTab: message.payload?.preferTab,
      });
      return { ok: true, data: { ...opened, threadId: thread.id } };
    }
    case "CHAT_BOOTSTRAP": {
      const settings = await loadSettings();
      return { ok: true, data: await bootstrapChat(settings, chatStore, message.payload?.threadId) };
    }
    case "CHAT_LIST_THREADS": {
      return { ok: true, data: await chatStore.listThreads() };
    }
    case "CHAT_CREATE_THREAD": {
      const thread = await chatStore.createThread({ context: message.payload?.context ?? null });
      return { ok: true, data: await threadPayload(thread) };
    }
    case "CHAT_SWITCH_THREAD": {
      const thread = await chatStore.getThread(message.payload.threadId);
      if (!thread) return { ok: false, error: { code: "unknown", message: "Thread not found." } };
      await chatStore.setActiveThreadId(thread.id);
      return { ok: true, data: await threadPayload(thread) };
    }
    case "CHAT_DELETE_THREAD": {
      await chatStore.deleteThread(message.payload.threadId);
      const thread = await chatStore.ensureActiveThread();
      return { ok: true, data: await threadPayload(thread) };
    }
    case "CHAT_SEND": {
      const settings = await loadSettings();
      const thread = await chatStore.getThread(message.payload.threadId);
      if (!thread) return { ok: false, error: { code: "unknown", message: "Thread not found." } };
      if (parseSlashCommand(message.payload.text)) {
        const result = await handleSlashCommand(thread, message.payload.text, chatStore);
        if (result?.created) return { ok: true, data: await threadPayload(result.created) };
        if (result) {
          const noted = await chatStore.saveThread({
            ...result.thread,
            messages:
              result.thread.messages.length === 0 && message.payload.text.trim() === "/clear"
                ? []
                : [
                    ...result.thread.messages,
                    {
                      id: `slash_${Date.now()}`,
                      role: "assistant",
                      content: result.reply,
                      createdAt: Date.now(),
                    },
                  ],
          });
          return { ok: true, data: await threadPayload(noted) };
        }
      }
      const tabId = await findGithubTabId(settings, sender.tab?.id);
      try {
        const next = await runChatTurn(
          settings,
          message.payload.threadId,
          message.payload.text,
          {
            store: chatStore,
            tabId,
            sessionFetch: chatSessionFetch(settings, tabId),
          },
          message.payload.toolsEnabled,
        );
        return { ok: true, data: await threadPayload(next) };
      } catch (error) {
        const latest = (await chatStore.getThread(message.payload.threadId)) ?? thread;
        if (error instanceof ReviewError) {
          return { ok: true, data: await threadPayload(latest) };
        }
        throw error;
      }
    }
    case "CHAT_STOP": {
      stopChatTurn(message.payload.threadId);
      return { ok: true };
    }
    case "CHAT_SET_CONTEXT": {
      const thread = await chatStore.getThread(message.payload.threadId);
      if (!thread) return { ok: false, error: { code: "unknown", message: "Thread not found." } };
      const context = message.payload.context as RepoContext | null;
      const next = await chatStore.saveThread({
        ...thread,
        context,
        toolsEnabled: Boolean(context),
      });
      return { ok: true, data: next };
    }
    case "CHAT_DETECT_CONTEXT": {
      const settings = await loadSettings();
      return { ok: true, data: await detectRepoContextFromBrowser(settings) };
    }
    case "CHAT_SET_TOOLS": {
      const thread = await chatStore.getThread(message.payload.threadId);
      if (!thread) return { ok: false, error: { code: "unknown", message: "Thread not found." } };
      const next = await chatStore.saveThread({ ...thread, toolsEnabled: message.payload.toolsEnabled });
      return { ok: true, data: next };
    }
    case "CHAT_CLEAR_PATCH": {
      const thread = await chatStore.getThread(message.payload.threadId);
      if (!thread) return { ok: false, error: { code: "unknown", message: "Thread not found." } };
      return { ok: true, data: await clearThreadPatch(thread, chatStore, message.payload.path) };
    }
    case "CHAT_GET_PATCH": {
      const thread = await chatStore.getThread(message.payload.threadId);
      if (!thread) return { ok: false, error: { code: "unknown", message: "Thread not found." } };
      return { ok: true, data: await exportThreadPatch(thread) };
    }
    default:
      return { ok: false, error: { code: "unknown", message: "Unknown message." } };
  }
}

export type { Settings };
