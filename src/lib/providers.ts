import type { ApiStyle, ProviderErrorInfo, Settings } from "../shared/types";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface BuiltRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const suffix = path.replace(/^\/+/, "");
  if (base.endsWith("/v1") && suffix.startsWith("v1/")) {
    return `${base}/${suffix.slice(3)}`;
  }
  return `${base}/${suffix}`;
}

export function resolveApiStyle(settings: Settings): ApiStyle {
  if (settings.provider === "anthropic") return "anthropic";
  if (settings.provider === "custom") return settings.apiStyle;
  return "openai";
}

export function originPatternFromBaseUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  return `${url.origin}/*`;
}

export interface ProviderRequestOptions {
  jsonMode?: boolean;
  tools?: unknown[];
  rawMessages?: unknown[];
  maxTokens?: number;
}

export function buildOpenAIRequest(
  settings: Settings,
  messages: ChatMessage[],
  options: ProviderRequestOptions = {},
): BuiltRequest {
  const url = joinUrl(settings.baseUrl, "chat/completions");
  const body: Record<string, unknown> = {
    model: settings.model,
    messages: options.rawMessages ?? messages,
    temperature: 0.2,
  };
  if (options.tools?.length) {
    body.tools = options.tools;
    body.tool_choice = "auto";
  } else if (options.jsonMode !== false) {
    body.response_format = { type: "json_object" };
  }
  return {
    url,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${settings.apiKey}`,
    },
    body,
  };
}

export function buildAnthropicRequest(
  settings: Settings,
  messages: ChatMessage[],
  options: ProviderRequestOptions = {},
): BuiltRequest {
  const source = (options.rawMessages ?? messages) as Array<{ role?: string; content?: unknown }>;
  const system = source
    .filter((message) => message.role === "system")
    .map((message) => (typeof message.content === "string" ? message.content : ""))
    .join("\n\n");
  const converted = source
    .filter((message) => message.role !== "system")
    .map((message) => ({
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.content ?? "",
    }));
  const base = settings.baseUrl.replace(/\/+$/, "");
  const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
  const body: Record<string, unknown> = {
    model: settings.model,
    max_tokens: options.maxTokens ?? 2048,
    temperature: 0.2,
    system,
    messages: converted,
  };
  if (options.tools?.length) body.tools = options.tools;
  return {
    url,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": settings.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body,
  };
}

export function buildProviderRequest(
  settings: Settings,
  messages: ChatMessage[],
  options: ProviderRequestOptions = {},
): BuiltRequest {
  return resolveApiStyle(settings) === "anthropic"
    ? buildAnthropicRequest(settings, messages, options)
    : buildOpenAIRequest(settings, messages, options);
}

export function extractOpenAIText(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    throw new Error("OpenAI-compatible response was not an object.");
  }
  const record = payload as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("OpenAI-compatible response did not include choices.");
  }
  const first = choices[0] as Record<string, unknown>;
  const message = first.message as Record<string, unknown> | undefined;
  if (message && typeof message.content === "string") return message.content;
  if (typeof first.text === "string") return first.text;
  if (Array.isArray(message?.content)) {
    return message.content
      .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : ""))
      .join("");
  }
  throw new Error("OpenAI-compatible response did not include message content.");
}

export function extractAnthropicText(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    throw new Error("Anthropic response was not an object.");
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.content)) {
    throw new Error("Anthropic response did not include content.");
  }
  const text = record.content
    .map((part) => {
      if (part && typeof part === "object" && (part as { type?: string }).type === "text") {
        return String((part as { text?: unknown }).text ?? "");
      }
      return "";
    })
    .join("");
  if (!text.trim()) {
    throw new Error("Anthropic response did not include text content.");
  }
  return text;
}

export function extractProviderText(settings: Settings, payload: unknown): string {
  return resolveApiStyle(settings) === "anthropic" ? extractAnthropicText(payload) : extractOpenAIText(payload);
}

export function classifyProviderError(status: number | undefined, body: string, networkMessage?: string): ProviderErrorInfo {
  if (networkMessage) {
    return { code: "network", message: `Network error: ${networkMessage}` };
  }
  const snippet = body.replace(/\s+/g, " ").trim().slice(0, 280);
  if (status === 401 || status === 403) {
    return { code: "invalid_key", message: "The API key was rejected. Check the key and provider settings.", status };
  }
  if (status === 404) {
    return { code: "not_found", message: "The model or endpoint was not found. Check the Base URL and model name.", status };
  }
  if (status === 429) {
    return { code: "rate_limit", message: "The provider rate-limited this request. Wait a moment and try again.", status };
  }
  if (status && status >= 400) {
    return {
      code: "http",
      message: snippet ? `Provider returned HTTP ${status}: ${snippet}` : `Provider returned HTTP ${status}.`,
      status,
    };
  }
  return { code: "unknown", message: snippet || "The provider request failed." };
}

export function parseJsonBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    const error = new Error("The provider returned malformed JSON.");
    (error as Error & { code?: string }).code = "malformed";
    throw error;
  }
}
