import { DEFAULT_SETTINGS } from "./defaults";
import type { Settings } from "./types";

const KEY = "nitAiSettings";

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const next: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === "string") next[key] = item;
  }
  return next;
}

export function normalizeSettings(value: Partial<Settings> | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    ghesHosts: Array.isArray(value?.ghesHosts) ? value.ghesHosts : [],
    githubPat: typeof value?.githubPat === "string" ? value.githubPat : "",
    githubPats: asStringRecord(value?.githubPats),
    mcpContextEnabled: value?.mcpContextEnabled !== false,
  };
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(KEY);
  const value = stored[KEY] as Partial<Settings> | undefined;
  return normalizeSettings(value);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next = normalizeSettings({
    ...current,
    ...patch,
    ghesHosts: patch.ghesHosts ?? current.ghesHosts,
    githubPats: patch.githubPats ?? current.githubPats,
  });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export function patForHost(settings: Settings, host: string): string {
  const normalized = host.trim().toLowerCase().replace(/^www\./, "");
  const perHost = settings.githubPats[normalized] || settings.githubPats[host.trim().toLowerCase()];
  if (perHost?.trim()) return perHost.trim();
  if (normalized === "github.com") return settings.githubPat.trim();
  return "";
}
