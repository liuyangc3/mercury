import type {
  CacheStats,
  ReviewRequest,
  ReviewResult,
  RuntimeResponse,
  SessionFetchResult,
  Settings,
  VirtualPatchExport,
} from "../shared/types";

export async function sendMessage<T>(message: unknown): Promise<RuntimeResponse<T>> {
  return chrome.runtime.sendMessage(message) as Promise<RuntimeResponse<T>>;
}

export async function getSettings(): Promise<Settings> {
  const response = await sendMessage<Settings>({ type: "GET_SETTINGS" });
  if (!response.ok || !response.data) {
    throw new Error(response.error?.message ?? "Could not load settings.");
  }
  return response.data;
}

export async function reviewFile(payload: ReviewRequest): Promise<ReviewResult> {
  const response = await sendMessage<ReviewResult>({ type: "REVIEW", payload });
  if (!response.ok || !response.data) {
    throw new Error(response.error?.message ?? "Review failed.");
  }
  return response.data;
}

export async function getCacheStats(): Promise<CacheStats> {
  const response = await sendMessage<CacheStats>({ type: "GET_CACHE_STATS" });
  if (!response.ok || !response.data) {
    throw new Error(response.error?.message ?? "Could not load cache stats.");
  }
  return response.data;
}

export async function getVirtualPatch(payload: {
  host: string;
  owner: string;
  repo: string;
  ref?: string;
}): Promise<VirtualPatchExport | null> {
  const response = await sendMessage<VirtualPatchExport | null>({ type: "GET_VIRTUAL_PATCH", payload });
  if (!response.ok) {
    throw new Error(response.error?.message ?? "Could not load virtual patch.");
  }
  return response.data ?? null;
}

export async function sessionFetch(url: string, accept?: string): Promise<SessionFetchResult> {
  try {
    const parsed = new URL(url, location.href);
    if (parsed.host !== location.host && parsed.hostname !== "api.github.com") {
      return { ok: false, status: 0, body: "", error: "Session fetch is limited to the current GitHub host." };
    }
    const response = await fetch(parsed.toString(), {
      method: "GET",
      credentials: "include",
      headers: accept ? { Accept: accept } : undefined,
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
