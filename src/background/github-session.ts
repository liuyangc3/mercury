import { isGithubHost } from "../lib/ghes";
import { normalizeHost } from "../lib/repo-context";
import type { SessionFetchResult } from "../shared/types";

export function allowedSessionUrl(url: string, ghesHosts: string[]): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    return (
      isGithubHost(parsed.host, ghesHosts) ||
      isGithubHost(parsed.hostname, ghesHosts) ||
      parsed.hostname === "api.github.com" ||
      parsed.hostname === "raw.githubusercontent.com"
    );
  } catch {
    return false;
  }
}

export async function credentialedGithubFetch(url: string, accept?: string): Promise<SessionFetchResult> {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: accept ? { Accept: accept } : undefined,
      credentials: "include",
    });
    return {
      ok: response.ok,
      status: response.status,
      body: await response.text(),
      contentType: response.headers.get("content-type") ?? undefined,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: "",
      error: error instanceof Error ? error.message : "Session fetch failed.",
    };
  }
}

export async function sessionFetchViaTab(
  tabId: number | undefined,
  url: string,
  accept: string | undefined,
  ghesHosts: string[],
): Promise<SessionFetchResult> {
  if (!allowedSessionUrl(url, ghesHosts)) {
    return { ok: false, status: 0, body: "", error: "Refusing to fetch a non-GitHub URL." };
  }

  const direct = await credentialedGithubFetch(url, accept);
  if (direct.ok || (direct.status !== 0 && direct.status !== 401 && direct.status !== 403)) {
    return direct;
  }

  if (!tabId) return direct;
  try {
    const bridged = (await chrome.tabs.sendMessage(tabId, {
      type: "GITHUB_SESSION_FETCH",
      url,
      accept,
    })) as SessionFetchResult | undefined;
    if (bridged && typeof bridged.status === "number") return bridged;
  } catch {
    // The tab may not have a content script yet.
  }
  return direct;
}

export function hostFromUrl(url: string): string {
  try {
    return normalizeHost(new URL(url).host);
  } catch {
    return "";
  }
}
