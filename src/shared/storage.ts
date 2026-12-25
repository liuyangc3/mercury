import { DEFAULT_SETTINGS } from "./defaults";
import type { Settings } from "./types";

const KEY = "nitAiSettings";

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(KEY);
  const value = stored[KEY] as Partial<Settings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    ghesHosts: Array.isArray(value?.ghesHosts) ? value.ghesHosts : [],
  };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next: Settings = {
    ...current,
    ...patch,
    ghesHosts: patch.ghesHosts ?? current.ghesHosts,
  };
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}
