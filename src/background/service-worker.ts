import { loadSettings, saveSettings } from "../shared/storage";
import type { RuntimeMessage, RuntimeResponse, Settings } from "../shared/types";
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

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  void handleMessage(message)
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

async function handleMessage(message: RuntimeMessage): Promise<RuntimeResponse> {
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
      const result = await runReview(settings, message.payload);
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
    default:
      return { ok: false, error: { code: "unknown", message: "Unknown message." } };
  }
}

export type { Settings };
