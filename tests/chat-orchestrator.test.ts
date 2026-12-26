import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runChatTurn, stopChatTurn } from "../src/background/chat";
import { ChatStore } from "../src/lib/chat-store";
import { repoCache } from "../src/lib/repo-cache";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";
import type { Settings } from "../src/shared/types";

const SHA = "a".repeat(40);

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

function githubAndModel(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init)) as unknown as typeof fetch;
}

describe("chat orchestrator", () => {
  let store: ChatStore;

  beforeEach(async () => {
    store = new ChatStore({ forceMemory: true });
    await store.clear();
    await repoCache.clear();
    vi.stubGlobal("chrome", {
      permissions: { contains: vi.fn(async () => true) },
      runtime: { sendMessage: vi.fn(async () => undefined) },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("answers codebase questions with OpenAI read/glob/rg tools", async () => {
    const thread = await store.createThread({
      context: { host: "github.com", owner: "acme", repo: "app", ref: "main" },
    });
    const fetchImpl = githubAndModel((url, init) => {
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
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          tools?: unknown[];
          messages?: Array<{ role: string; content?: string }>;
        };
        const toolMessages = body.messages?.filter((message) => message.role === "tool") ?? [];
        if (toolMessages.length === 0) {
          expect(body.tools?.length).toBeGreaterThan(0);
          return jsonResponse({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    { id: "call_1", type: "function", function: { name: "glob", arguments: JSON.stringify({ pattern: "src/**/*.ts" }) } },
                    { id: "call_2", type: "function", function: { name: "rg", arguments: JSON.stringify({ pattern: "answer" }) } },
                    { id: "call_3", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "src/a.ts" }) } },
                  ],
                },
              },
            ],
          });
        }
        return jsonResponse({
          choices: [{ message: { role: "assistant", content: "src/a.ts exports answer = 41." } }],
        });
      }
      return jsonResponse({ error: url }, 500);
    });

    const events: string[] = [];
    const next = await runChatTurn(settings(), thread.id, "Where is answer defined?", {
      store,
      fetchImpl,
      skipPermissionCheck: true,
      onEvent: (event) => {
        if (event.kind === "activity") events.push(event.activity.name);
      },
    });
    expect(next.messages.at(-1)?.content).toContain("answer = 41");
    expect(next.messages.at(-1)?.activities?.map((item) => item.name)).toEqual(["glob", "rg", "read"]);
    expect(events).toContain("read");
  });

  it("persists virtual writes across turns so later reads see the overlay", async () => {
    const thread = await store.createThread({
      context: { host: "github.com", owner: "acme", repo: "app", ref: "main" },
    });
    let turn = 0;
    const fetchImpl = githubAndModel((url, init) => {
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
        const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ role: string; content?: string }> };
        const sawTool = body.messages?.some((message) => message.role === "tool");
        if (!sawTool && turn === 0) {
          return jsonResponse({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "write_1",
                      type: "function",
                      function: {
                        name: "write",
                        arguments: JSON.stringify({ path: "src/a.ts", old_string: "41", new_string: "42" }),
                      },
                    },
                  ],
                },
              },
            ],
          });
        }
        if (!sawTool && turn === 1) {
          return jsonResponse({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    { id: "read_2", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "src/a.ts" }) } },
                  ],
                },
              },
            ],
          });
        }
        const toolText = body.messages?.filter((message) => message.role === "tool").map((message) => message.content).join("\n") ?? "";
        if (turn === 1) expect(toolText).toContain("42");
        return jsonResponse({
          choices: [{ message: { role: "assistant", content: turn === 0 ? "Updated answer to 42." : "The overlay now has 42." } }],
        });
      }
      return jsonResponse({ error: url }, 500);
    });

    const first = await runChatTurn(settings(), thread.id, "Change answer to 42", {
      store,
      fetchImpl,
      skipPermissionCheck: true,
    });
    expect(first.overlay && Object.keys(first.overlay).length).toBeGreaterThan(0);
    expect(first.messages.at(-1)?.patches?.[0]?.path).toBe("src/a.ts");
    turn = 1;
    const second = await runChatTurn(settings(), thread.id, "Read the file again", {
      store,
      fetchImpl,
      skipPermissionCheck: true,
    });
    expect(second.messages.at(-1)?.content).toContain("42");
  });

  it("runs Anthropic tool_use rounds and falls back when tools are rejected", async () => {
    const thread = await store.createThread({
      context: { host: "github.com", owner: "acme", repo: "app", ref: "main" },
    });
    const anthropicFetch = githubAndModel((url, init) => {
      if (url.includes("/commits/")) return jsonResponse({ sha: SHA });
      if (url.includes("/git/trees/")) return jsonResponse({ tree: [{ path: "README.md", type: "blob", size: 6 }] });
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
          return jsonResponse({ content: [{ type: "tool_use", id: "tool_1", name: "glob", input: { pattern: "*.md" } }] });
        }
        return jsonResponse({ content: [{ type: "text", text: "README.md is the docs file." }] });
      }
      return jsonResponse({ error: url }, 500);
    });

    const anthropic = await runChatTurn(
      settings({
        provider: "anthropic",
        apiStyle: "anthropic",
        baseUrl: "https://api.anthropic.com",
        model: "claude-3-5-sonnet-latest",
      }),
      thread.id,
      "List markdown files",
      { store, fetchImpl: anthropicFetch, skipPermissionCheck: true },
    );
    expect(anthropic.messages.at(-1)?.content).toContain("README.md");

    const fallbackThread = await store.createThread({
      context: { host: "github.com", owner: "acme", repo: "app", ref: "main" },
    });
    const fallbackFetch = githubAndModel((url, init) => {
      if (url.includes("/chat/completions")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { tools?: unknown[] };
        if (body.tools) return new Response("tools are not supported", { status: 400 });
        return jsonResponse({ choices: [{ message: { content: "Plain chat fallback." } }] });
      }
      return jsonResponse({ error: url }, 500);
    });
    const fallback = await runChatTurn(settings(), fallbackThread.id, "Hello", {
      store,
      fetchImpl: fallbackFetch,
      skipPermissionCheck: true,
    });
    expect(fallback.messages.at(-1)?.content).toBe("Plain chat fallback.");
  });

  it("falls back to plain chat when no repo context is bound", async () => {
    const thread = await store.createThread({ context: null });
    const fetchImpl = githubAndModel((url, init) => {
      expect(url.includes("api.github.com")).toBe(false);
      const body = JSON.parse(String(init?.body ?? "{}")) as { tools?: unknown[] };
      expect(body.tools).toBeUndefined();
      return jsonResponse({ choices: [{ message: { content: "No repository is bound." } }] });
    });
    const next = await runChatTurn(settings(), thread.id, "Hi", { store, fetchImpl, skipPermissionCheck: true });
    expect(next.messages.at(-1)?.content).toContain("No repository");
  });

  it("aborts an in-flight turn when Stop is requested", async () => {
    const thread = await store.createThread({ context: null });
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }) as unknown as typeof fetch;

    const pending = runChatTurn(settings(), thread.id, "Wait", { store, fetchImpl, skipPermissionCheck: true });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    expect(stopChatTurn(thread.id)).toBe(true);
    const aborted = await pending;
    expect(aborted.messages.at(-1)?.content).toBe("Stopped.");
  });
});
