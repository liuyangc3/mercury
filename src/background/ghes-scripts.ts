import { ghesOriginPatterns, ghesScriptId, normalizeGhesHost } from "../lib/ghes";

export async function registerGhesScripts(hosts: string[]): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const ours = existing.filter((script) => script.id.startsWith("nit-ai-ghes-"));
  if (ours.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: ours.map((script) => script.id) });
  }

  const scripts: chrome.scripting.RegisteredContentScript[] = [];
  for (const host of hosts) {
    const normalized = normalizeGhesHost(host);
    const origins = ghesOriginPatterns(normalized);
    const granted = await chrome.permissions.contains({ origins });
    if (!granted) continue;
    scripts.push({
      id: ghesScriptId(normalized),
      matches: origins,
      js: ["content.js"],
      css: ["content.css"],
      runAt: "document_idle",
      persistAcrossSessions: true,
    });
  }

  if (scripts.length > 0) {
    await chrome.scripting.registerContentScripts(scripts);
  }
}
