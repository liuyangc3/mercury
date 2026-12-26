import { loadSettings, saveSettings } from "../shared/storage";
import type { RuntimeMessage, RuntimeResponse, Settings } from "../shared/types";
import { sessionOverlay } from "../lib/overlay";
import { repoCache } from "../lib/repo-cache";
import { sessionFetchViaTab } from "./github-session";
import { registerGhesScripts } from "./ghes-scripts";
import { ReviewError, runReview, testConnection } from "./review";

async function syncScripts(): Promise<void> {
  const settings = await loadSettings();
  await registerGhesScripts(settings.ghesHosts);
}

chrome.runtime.onInstalled.addListener(() => {
  void syncScripts();
});

chrome.runtime.onStartup.addListener(() => {
  void syncScripts();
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
    default:
      return { ok: false, error: { code: "unknown", message: "Unknown message." } };
  }
}

export type { Settings };
