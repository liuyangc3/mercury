import { ghesOriginPatterns, normalizeGhesHost } from "../lib/ghes";
import { originPatternFromBaseUrl } from "../lib/providers";
import { PROVIDER_PRESETS } from "../shared/defaults";
import type { ApiStyle, CacheStats, ProviderId, ReviewLanguage, RuntimeResponse, Settings } from "../shared/types";

const els = {
  provider: document.querySelector<HTMLSelectElement>("#provider")!,
  hint: document.querySelector("#provider-hint")!,
  apiStyle: document.querySelector<HTMLSelectElement>("#api-style")!,
  baseUrl: document.querySelector<HTMLInputElement>("#base-url")!,
  apiKey: document.querySelector<HTMLInputElement>("#api-key")!,
  model: document.querySelector<HTMLInputElement>("#model")!,
  language: document.querySelector<HTMLSelectElement>("#language")!,
  instructions: document.querySelector<HTMLTextAreaElement>("#instructions")!,
  maxChars: document.querySelector<HTMLInputElement>("#max-chars")!,
  autoAnalyze: document.querySelector<HTMLInputElement>("#auto-analyze")!,
  mcpContext: document.querySelector<HTMLInputElement>("#mcp-context")!,
  githubPat: document.querySelector<HTMLInputElement>("#github-pat")!,
  ghesPatList: document.querySelector("#ghes-pat-list")!,
  cacheStats: document.querySelector("#cache-stats")!,
  ghesHost: document.querySelector<HTMLInputElement>("#ghes-host")!,
  ghesList: document.querySelector("#ghes-list")!,
  message: document.querySelector("#message")!,
};

let settings: Settings | null = null;

function setMessage(text: string, kind: "ok" | "error" | "" = ""): void {
  els.message.textContent = text;
  els.message.className = `message ${kind}`.trim();
}

async function send<T>(message: unknown): Promise<RuntimeResponse<T>> {
  return chrome.runtime.sendMessage(message) as Promise<RuntimeResponse<T>>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderCacheStats(stats: CacheStats): void {
  els.cacheStats.textContent = `${stats.entries} entries · ${formatBytes(stats.bytes)} / ${formatBytes(stats.budgetBytes)} · ${stats.backend} · ${stats.hits} hits / ${stats.misses} misses`;
}

async function refreshCacheStats(): Promise<void> {
  const response = await send<CacheStats>({ type: "GET_CACHE_STATS" });
  if (!response.ok || !response.data) {
    els.cacheStats.textContent = response.error?.message ?? "Could not load cache status.";
    return;
  }
  renderCacheStats(response.data);
}

function collectGhesPats(): Record<string, string> {
  const next = { ...(settings?.githubPats ?? {}) };
  els.ghesPatList.querySelectorAll<HTMLInputElement>("input[data-ghes-pat]").forEach((input) => {
    const host = input.dataset.ghesPat;
    if (!host) return;
    if (input.value.trim()) next[host] = input.value.trim();
    else delete next[host];
  });
  return next;
}

function renderGhesPats(hosts: string[], pats: Record<string, string>): void {
  els.ghesPatList.innerHTML = "";
  for (const host of hosts) {
    const label = document.createElement("label");
    label.className = "pat-row";
    label.textContent = `${host} personal access token`;
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "off";
    input.placeholder = `Optional PAT for ${host}`;
    input.dataset.ghesPat = host;
    input.value = pats[host] ?? "";
    label.appendChild(input);
    els.ghesPatList.appendChild(label);
  }
}

function renderHosts(hosts: string[]): void {
  els.ghesList.innerHTML = "";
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
    els.ghesList.appendChild(item);
  }
}

function fill(next: Settings): void {
  settings = next;
  els.provider.innerHTML = "";
  for (const [id, preset] of Object.entries(PROVIDER_PRESETS)) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = preset.label;
    els.provider.appendChild(option);
  }
  els.provider.value = next.provider;
  els.hint.textContent = PROVIDER_PRESETS[next.provider].hint;
  els.apiStyle.value = next.apiStyle;
  els.apiStyle.disabled = next.provider !== "custom";
  els.baseUrl.value = next.baseUrl;
  els.apiKey.value = next.apiKey;
  els.model.value = next.model;
  els.language.value = next.language;
  els.instructions.value = next.customInstructions;
  els.maxChars.value = String(next.maxChars);
  els.autoAnalyze.checked = next.autoAnalyze;
  els.mcpContext.checked = next.mcpContextEnabled;
  els.githubPat.value = next.githubPat;
  renderHosts(next.ghesHosts);
  renderGhesPats(next.ghesHosts, next.githubPats);
}

async function load(): Promise<void> {
  const response = await send<Settings>({ type: "GET_SETTINGS" });
  if (!response.ok || !response.data) {
    setMessage(response.error?.message ?? "Could not load settings.", "error");
    return;
  }
  fill(response.data);
  await refreshCacheStats();
}

async function ensureGithubApiAccess(pat: string): Promise<void> {
  if (!pat.trim()) return;
  const granted = await chrome.permissions.request({ origins: ["https://api.github.com/*"] });
  if (!granted) throw new Error("Permission for https://api.github.com was not granted.");
}

async function save(): Promise<Settings> {
  const origin = originPatternFromBaseUrl(els.baseUrl.value.trim());
  const granted = await chrome.permissions.request({ origins: [origin] });
  if (!granted) throw new Error(`Permission for ${origin} was not granted.`);
  await ensureGithubApiAccess(els.githubPat.value);
  const response = await send<Settings>({
    type: "SAVE_SETTINGS",
    payload: {
      provider: els.provider.value as ProviderId,
      apiStyle: els.apiStyle.value as ApiStyle,
      baseUrl: els.baseUrl.value.trim(),
      apiKey: els.apiKey.value,
      model: els.model.value.trim(),
      language: els.language.value as ReviewLanguage,
      customInstructions: els.instructions.value,
      maxChars: Number(els.maxChars.value) || 80_000,
      autoAnalyze: els.autoAnalyze.checked,
      mcpContextEnabled: els.mcpContext.checked,
      githubPat: els.githubPat.value,
      githubPats: collectGhesPats(),
    },
  });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Save failed.");
  fill(response.data);
  return response.data;
}

async function addHost(): Promise<void> {
  const host = normalizeGhesHost(els.ghesHost.value);
  const granted = await chrome.permissions.request({ origins: ghesOriginPatterns(host) });
  if (!granted) throw new Error("Permission for that GitHub Enterprise host was not granted.");
  const hosts = Array.from(new Set([...(settings?.ghesHosts ?? []), host]));
  const response = await send<Settings>({ type: "REGISTER_GHES", hosts });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Could not add host.");
  els.ghesHost.value = "";
  fill(response.data);
}

async function removeHost(host: string): Promise<void> {
  const hosts = (settings?.ghesHosts ?? []).filter((item) => item !== host);
  const response = await send<Settings>({ type: "REGISTER_GHES", hosts });
  if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Could not remove host.");
  fill(response.data);
}

els.provider.addEventListener("change", () => {
  const provider = els.provider.value as ProviderId;
  const preset = PROVIDER_PRESETS[provider];
  els.hint.textContent = preset.hint;
  els.baseUrl.value = preset.baseUrl;
  els.model.value = preset.model;
  els.apiStyle.value = preset.apiStyle;
  els.apiStyle.disabled = provider !== "custom";
});

document.querySelector("#save")?.addEventListener("click", () => {
  void save()
    .then(() => setMessage("Saved.", "ok"))
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Save failed.", "error"));
});

document.querySelector("#test")?.addEventListener("click", () => {
  void (async () => {
    await save();
    setMessage("Testing…");
    const response = await send<{ preview: string }>({ type: "TEST_CONNECTION" });
    if (!response.ok) throw new Error(response.error?.message ?? "Connection failed.");
    setMessage("Connection succeeded.", "ok");
  })().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Connection failed.", "error"));
});

document.querySelector("#add-ghes")?.addEventListener("click", () => {
  void addHost()
    .then(() => setMessage("Host added. Reload GitHub Enterprise tabs.", "ok"))
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not add host.", "error"));
});

document.querySelector("#clear-cache")?.addEventListener("click", () => {
  void send<CacheStats>({ type: "CLEAR_REPO_CACHE" })
    .then((response) => {
      if (!response.ok || !response.data) throw new Error(response.error?.message ?? "Could not clear cache.");
      renderCacheStats(response.data);
      setMessage("Repository cache cleared.", "ok");
    })
    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not clear cache.", "error"));
});

void load();
