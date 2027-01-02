import { ghesOriginPatterns, normalizeGhesHost } from "../lib/ghes";
import { originPatternFromBaseUrl } from "../lib/providers";
import { PROVIDER_PRESETS } from "../shared/defaults";
import type { CacheStats, ProviderId, RuntimeResponse, Settings } from "../shared/types";

const providerEl = document.querySelector<HTMLSelectElement>("#provider")!;
const modelEl = document.querySelector<HTMLInputElement>("#model")!;
const apiKeyEl = document.querySelector<HTMLInputElement>("#api-key")!;
const githubPatEl = document.querySelector<HTMLInputElement>("#github-pat")!;
const mcpContextEl = document.querySelector<HTMLInputElement>("#mcp-context")!;
const cacheStatsEl = document.querySelector("#cache-stats")!;
const statusEl = document.querySelector("#status")!;
const messageEl = document.querySelector("#message")!;
const ghesHostEl = document.querySelector<HTMLInputElement>("#ghes-host")!;
const ghesListEl = document.querySelector("#ghes-list")!;

let settings: Settings | null = null;

function setMessage(text: string, kind: "ok" | "error" | "" = ""): void {
  messageEl.textContent = text;
  messageEl.className = `message ${kind}`.trim();
}

async function send<T>(message: unknown): Promise<RuntimeResponse<T>> {
  return chrome.runtime.sendMessage(message) as Promise<RuntimeResponse<T>>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function refreshCacheStats(): Promise<void> {
  const response = await send<CacheStats>({ type: "GET_CACHE_STATS" });
  if (!response.ok || !response.data) {
    cacheStatsEl.textContent = response.error?.message ?? "Could not load cache status.";
    return;
  }
  const stats = response.data;
  cacheStatsEl.textContent = `Cache: ${stats.entries} entries, ${formatBytes(stats.bytes)}`;
}

async function requestProviderAccess(baseUrl: string): Promise<void> {
  const origin = originPatternFromBaseUrl(baseUrl);
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) throw new Error(`Permission for ${origin} was not granted.`);
}

function renderHosts(hosts: string[]): void {
  ghesListEl.innerHTML = "";
  if (hosts.length === 0) {
    const empty = document.createElement("li");
    empty.textContent = "github.com is enabled.";
    ghesListEl.appendChild(empty);
    return;
  }
  for (const host of hosts) {
    const item = document.createElement("li");
    item.innerHTML = `<span>${host}</span>`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      void removeHost(host);
    });
    item.appendChild(remove);
    ghesListEl.appendChild(item);
  }
}

function fillForm(next: Settings): void {
  settings = next;
  providerEl.innerHTML = "";
  for (const [id, preset] of Object.entries(PROVIDER_PRESETS)) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = preset.label;
    providerEl.appendChild(option);
  }
  providerEl.value = next.provider;
  modelEl.value = next.model;
  apiKeyEl.value = next.apiKey;
  githubPatEl.value = next.githubPat;
  mcpContextEl.checked = next.mcpContextEnabled;
  statusEl.textContent = next.apiKey ? `${PROVIDER_PRESETS[next.provider].label} · ${next.model}` : "Add an API key to start";
  renderHosts(next.ghesHosts);
}

async function load(): Promise<void> {
  const response = await send<Settings>({ type: "GET_SETTINGS" });
  if (!response.ok || !response.data) {
    setMessage(response.error?.message ?? "Could not load settings.", "error");
    return;
  }
  fillForm(response.data);
  await refreshCacheStats();
}

async function save(): Promise<Settings> {
  if (!settings) throw new Error("Settings are not loaded.");
  const provider = providerEl.value as ProviderId;
  const preset = PROVIDER_PRESETS[provider];
  const baseUrl = provider === settings.provider ? settings.baseUrl : preset.baseUrl;
  await requestProviderAccess(baseUrl);
  if (githubPatEl.value.trim()) {
    const granted = await chrome.permissions.request({ origins: ["https://api.github.com/*"] });
    if (!granted) throw new Error("Permission for https://api.github.com was not granted.");
  }
  const response = await send<Settings>({
    type: "SAVE_SETTINGS",
    payload: {
      provider,
      apiStyle: provider === "custom" ? settings.apiStyle : preset.apiStyle,
      baseUrl,
      model: modelEl.value.trim() || preset.model,
      apiKey: apiKeyEl.value,
      githubPat: githubPatEl.value,
      mcpContextEnabled: mcpContextEl.checked,
    },
  });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Save failed.");
  fillForm(response.data);
  return response.data;
}

async function addHost(): Promise<void> {
  const host = normalizeGhesHost(ghesHostEl.value);
  const origins = ghesOriginPatterns(host);
  const granted = await chrome.permissions.request({ origins });
  if (!granted) throw new Error("Permission for that GitHub Enterprise host was not granted.");
  const hosts = Array.from(new Set([...(settings?.ghesHosts ?? []), host]));
  const response = await send<Settings>({ type: "REGISTER_GHES", hosts });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Could not add host.");
  ghesHostEl.value = "";
  fillForm(response.data);
}

async function removeHost(host: string): Promise<void> {
  const hosts = (settings?.ghesHosts ?? []).filter((item) => item !== host);
  const response = await send<Settings>({ type: "REGISTER_GHES", hosts });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Could not remove host.");
  fillForm(response.data);
}

providerEl.addEventListener("change", () => {
  const preset = PROVIDER_PRESETS[providerEl.value as ProviderId];
  if (!modelEl.value || Object.values(PROVIDER_PRESETS).some((item) => item.model === modelEl.value)) {
    modelEl.value = preset.model;
  }
});

document.querySelector("#save")?.addEventListener("click", () => {
  void save()
    .then(() => setMessage("Saved.", "ok"))
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Save failed.", "error"));
});

document.querySelector("#test")?.addEventListener("click", () => {
  void (async () => {
    const next = await save();
    setMessage("Testing…");
    const response = await send<{ preview: string }>({ type: "TEST_CONNECTION" });
    if (!response.ok) throw new Error(response.error?.message ?? "Connection failed.");
    setMessage(`Connected to ${next.model}.`, "ok");
  })().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Connection failed.", "error"));
});

document.querySelector("#analyze")?.addEventListener("click", () => {
  void send({ type: "ANALYZE_ACTIVE_TAB" })
    .then((response) => {
      if (!response.ok) throw new Error(response.error?.message ?? "Could not analyze this page.");
      setMessage("Analyzing the current GitHub page.", "ok");
    })
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Analyze failed.", "error"));
});

document.querySelector("#add-ghes")?.addEventListener("click", () => {
  void addHost()
    .then(() => setMessage("GitHub Enterprise host added. Reload that tab.", "ok"))
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not add host.", "error"));
});

document.querySelector("#clear-cache")?.addEventListener("click", () => {
  void send<CacheStats>({ type: "CLEAR_REPO_CACHE" })
    .then((response) => {
      if (!response.ok) throw new Error(response.error?.message ?? "Could not clear cache.");
      void refreshCacheStats();
      setMessage("Repository cache cleared.", "ok");
    })
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not clear cache.", "error"));
});

document.querySelector("#open-options")?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

document.querySelector("#open-chat")?.addEventListener("click", () => {
  void (async () => {
    try {
      const current = await chrome.windows.getCurrent();
      if (chrome.sidePanel?.open && current.id !== undefined) {
        await chrome.sidePanel.open({ windowId: current.id });
        window.close();
        return;
      }
    } catch {
      // Fall back to a full chat tab when the side panel cannot open.
    }
    await chrome.tabs.create({ url: chrome.runtime.getURL("chat.html?mode=tab") });
    window.close();
  })().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not open chat.", "error"));
});

void load();
