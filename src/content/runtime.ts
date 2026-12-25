import type { ReviewRequest, ReviewResult, RuntimeResponse, Settings } from "../shared/types";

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
