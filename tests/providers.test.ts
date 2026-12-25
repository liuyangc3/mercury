import { describe, expect, it } from "vitest";
import {
  buildAnthropicRequest,
  buildOpenAIRequest,
  buildProviderRequest,
  classifyProviderError,
  extractAnthropicText,
  extractOpenAIText,
  joinUrl,
  originPatternFromBaseUrl,
  parseJsonBody,
} from "../src/lib/providers";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";
import type { Settings } from "../src/shared/types";

const messages = [
  { role: "system" as const, content: "Return JSON." },
  { role: "user" as const, content: "Review this." },
];

describe("provider request and response handling", () => {
  it("builds LiteLLM / OpenAI-compatible chat completion requests", () => {
    const settings: Settings = { ...DEFAULT_SETTINGS, apiKey: "sk-test", baseUrl: "http://localhost:4000/v1" };
    const request = buildOpenAIRequest(settings, messages);
    expect(request.url).toBe("http://localhost:4000/v1/chat/completions");
    expect(request.headers.Authorization).toBe("Bearer sk-test");
    expect(request.body).toMatchObject({
      model: "gpt-4o-mini",
      response_format: { type: "json_object" },
    });
  });

  it("joins base URLs that already include or omit /v1", () => {
    expect(joinUrl("https://api.openai.com/v1", "chat/completions")).toBe("https://api.openai.com/v1/chat/completions");
    expect(joinUrl("https://proxy.example/v1/", "/v1/chat/completions")).toBe("https://proxy.example/v1/chat/completions");
  });

  it("builds Anthropic Messages API requests", () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      provider: "anthropic",
      apiStyle: "anthropic",
      baseUrl: "https://api.anthropic.com",
      apiKey: "ant-key",
      model: "claude-3-5-sonnet-latest",
    };
    const request = buildAnthropicRequest(settings, messages);
    expect(request.url).toBe("https://api.anthropic.com/v1/messages");
    expect(request.headers["x-api-key"]).toBe("ant-key");
    expect(request.body).toMatchObject({
      model: "claude-3-5-sonnet-latest",
      system: "Return JSON.",
      messages: [{ role: "user", content: "Review this." }],
    });
    expect(buildProviderRequest(settings, messages).url).toContain("/v1/messages");
  });

  it("extracts text from OpenAI-compatible and Anthropic payloads", () => {
    expect(
      extractOpenAIText({
        choices: [{ message: { content: '{"findings":[]}' } }],
      }),
    ).toBe('{"findings":[]}');
    expect(
      extractAnthropicText({
        content: [{ type: "text", text: '{"ok":true}' }],
      }),
    ).toBe('{"ok":true}');
  });

  it("classifies auth, rate-limit, and network errors", () => {
    expect(classifyProviderError(401, "nope").code).toBe("invalid_key");
    expect(classifyProviderError(429, "slow down").code).toBe("rate_limit");
    expect(classifyProviderError(404, "missing").code).toBe("not_found");
    expect(classifyProviderError(undefined, "", "Failed to fetch").code).toBe("network");
  });

  it("rejects malformed provider JSON", () => {
    expect(() => parseJsonBody("{nope")).toThrow(/malformed JSON/);
  });

  it("derives a host permission pattern from the base URL", () => {
    expect(originPatternFromBaseUrl("http://localhost:4000/v1")).toBe("http://localhost:4000/*");
  });
});
