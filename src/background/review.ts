import { parseReviewJson } from "../lib/parse-review";
import { buildReviewMessages, buildTestMessages, truncateContent } from "../lib/prompt";
import {
  buildProviderRequest,
  classifyProviderError,
  extractProviderText,
  originPatternFromBaseUrl,
  parseJsonBody,
} from "../lib/providers";
import type { ProviderErrorInfo, ReviewRequest, ReviewResult, Settings } from "../shared/types";

export class ReviewError extends Error {
  info: ProviderErrorInfo;

  constructor(info: ProviderErrorInfo) {
    super(info.message);
    this.name = "ReviewError";
    this.info = info;
  }
}

async function ensureHostPermission(baseUrl: string): Promise<void> {
  try {
    const origin = originPatternFromBaseUrl(baseUrl);
    const granted = await chrome.permissions.contains({ origins: [origin] });
    if (!granted) {
      throw new ReviewError({
        code: "permission",
        message: `Grant access to ${origin} from the Mercury AI popup or options page, then try again.`,
      });
    }
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    throw new ReviewError({
      code: "permission",
      message: "The provider Base URL is invalid.",
    });
  }
}

async function callProvider(settings: Settings, messages: ReturnType<typeof buildReviewMessages>, jsonMode = true): Promise<string> {
  if (!settings.apiKey.trim()) {
    throw new ReviewError({ code: "missing_key", message: "Add an API key in the Mercury AI popup or options page." });
  }

  await ensureHostPermission(settings.baseUrl);
  const request = buildProviderRequest(settings, messages, { jsonMode });

  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
    });
  } catch (error) {
    throw new ReviewError(classifyProviderError(undefined, "", error instanceof Error ? error.message : "request failed"));
  }

  const text = await response.text();
  if (!response.ok) {
    if (jsonMode && response.status === 400 && /response_format|json_object/i.test(text)) {
      return callProvider(settings, messages, false);
    }
    throw new ReviewError(classifyProviderError(response.status, text));
  }

  try {
    const payload = parseJsonBody(text);
    return extractProviderText(settings, payload);
  } catch (error) {
    throw new ReviewError({
      code: "malformed",
      message: error instanceof Error ? error.message : "The provider returned a malformed response.",
    });
  }
}

export async function runReview(settings: Settings, request: ReviewRequest): Promise<ReviewResult> {
  const limited = truncateContent(request.content, settings.maxChars);
  const messages = buildReviewMessages({ ...request, content: limited.content }, settings, limited.truncated);
  const raw = await callProvider(settings, messages, true);
  const parsed = parseReviewJson(raw, request.path);
  return {
    findings: parsed.findings,
    truncated: limited.truncated,
    raw,
  };
}

export async function testConnection(settings: Settings): Promise<{ ok: true; preview: string }> {
  const raw = await callProvider(settings, buildTestMessages(), true);
  return { ok: true, preview: raw.slice(0, 200) };
}
