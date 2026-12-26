import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runReview } from "../src/background/review";
import { sessionOverlay } from "../src/lib/overlay";
import { repoCache } from "../src/lib/repo-cache";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";
import type { Settings } from "../src/shared/types";

const SHA = "1".repeat(40);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function settings(patch: Partial<Settings> = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    apiKey: "sk-test",
    githubPat: "ghp_test",
    mcpContextEnabled: true,
    ...patch,
  };
}

const reviewRequest = {
  path: "src/a.ts",
  mode: "file" as const,
  content: "File: src/a.ts\nexport const answer = 41;\n",
  repoContext: { host: "github.com", owner: "acme", repo: "app", ref: "main" },
};

describe("multi-turn review tool calling", () => {
  beforeEach(async () => {
    sessionOverlay.clear();
    await repoCache.clear();
    vi.stubGlobal("chrome", {
      permissions: {
        contains: vi.fn(async () => true),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("runs OpenAI-compatible tool calls and then parses findings", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/commits/")) return jsonResponse({ sha: SHA });
      if (url.includes("/git/trees/")) {
        return jsonResponse({ tree: [{ path: "src/a.ts", type: "blob", size: 24 }] });
      }
      if (url.includes("/contents/")) {
        return jsonResponse({
          type: "file",
          encoding: "base64",
          content: btoa("export const answer = 41;\n"),
          size: 24,
        });
      }
      if (url.includes("/chat/completions")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { tools?: unknown[]; messages?: Array<{ role: string }> };
        const sawTool = body.messages?.some((message) => message.role === "tool");
        if (!sawTool) {
          expect(body.tools?.length).toBeGreaterThan(0);
          return jsonResponse({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "read", arguments: JSON.stringify({ path: "src/a.ts" }) },
                    },
                  ],
                },
              },
            ],
          });
        }
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  findings: [
                    {
                      line: 1,
                      severity: "bug",
                      title: "Wrong answer",
                      explanation: "The constant should be 42.",
                      suggestion: "Set answer to 42.",
                    },
                  ],
                }),
              },
            },
          ],
        });
      }
      return jsonResponse({ error: url }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runReview(settings(), reviewRequest);
    expect(result.usedTools).toBe(true);
    expect(result.toolCalls).toBe(1);
    expect(result.findings[0]?.title).toBe("Wrong answer");
  });

  it("runs Anthropic tool_use rounds", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/commits/")) return jsonResponse({ sha: SHA });
      if (url.includes("/git/trees/")) {
        return jsonResponse({ tree: [{ path: "README.md", type: "blob", size: 6 }] });
      }
      if (url.includes("/contents/")) {
        return jsonResponse({ type: "file", encoding: "base64", content: btoa("hello\n"), size: 6 });
      }
      if (url.includes("/v1/messages")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          tools?: unknown[];
          messages?: Array<{ role: string; content: unknown }>;
        };
        const sawResult = body.messages?.some(
          (message) =>
            Array.isArray(message.content) &&
            message.content.some((part) => part && typeof part === "object" && (part as { type?: string }).type === "tool_result"),
        );
        if (!sawResult) {
          expect(body.tools?.length).toBeGreaterThan(0);
          return jsonResponse({
            content: [{ type: "tool_use", id: "tool_1", name: "glob", input: { pattern: "*.md" } }],
          });
        }
        return jsonResponse({
          content: [{ type: "text", text: JSON.stringify({ findings: [] }) }],
        });
      }
      return jsonResponse({ error: url }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runReview(
      settings({
        provider: "anthropic",
        apiStyle: "anthropic",
        baseUrl: "https://api.anthropic.com",
        model: "claude-3-5-sonnet-latest",
      }),
      reviewRequest,
    );
    expect(result.usedTools).toBe(true);
    expect(result.findings).toEqual([]);
  });

  it("falls back to the single-shot JSON review when tools are rejected", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("api.github.com")) return jsonResponse({ sha: SHA });
      if (url.includes("/chat/completions")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { tools?: unknown[]; response_format?: unknown };
        if (body.tools) {
          return new Response("tools are not supported", { status: 400 });
        }
        expect(body.response_format).toEqual({ type: "json_object" });
        return jsonResponse({
          choices: [{ message: { content: JSON.stringify({ findings: [] }) } }],
        });
      }
      return jsonResponse({ error: url }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runReview(settings(), reviewRequest);
    expect(result.usedTools).toBeFalsy();
    expect(result.findings).toEqual([]);
  });

  it("keeps the original single-shot path when MCP context is disabled", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url.includes("api.github.com")).toBe(false);
      const body = JSON.parse(String(init?.body ?? "{}")) as { tools?: unknown[] };
      expect(body.tools).toBeUndefined();
      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({ findings: [] }) } }],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await runReview(settings({ mcpContextEnabled: false }), reviewRequest);
    expect(result.findings).toEqual([]);
    expect(result.usedTools).toBeFalsy();
  });
});
