import { beforeEach, describe, expect, it, vi } from "vitest";
import { matchGlob } from "../src/lib/glob";
import { McpWorkspace } from "../src/lib/mcp-tools";
import { VirtualOverlay } from "../src/lib/overlay";
import { RepoApi } from "../src/lib/repo-api";
import { RepoCache } from "../src/lib/repo-cache";
import { unifiedDiff } from "../src/lib/unified-diff";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";

const SHA = "f".repeat(40);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function createWorkspace() {
  const files: Record<string, string> = {
    "src/a.ts": "export const answer = 41;\nexport const label = 'old';\n",
    "src/b.ts": "import { answer } from './a';\nconsole.log(answer);\n",
    "README.md": "Mercury demo\n",
  };

  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/commits/")) return jsonResponse({ sha: SHA });
    if (url.includes("/git/trees/")) {
      return jsonResponse({
        tree: Object.keys(files).map((path) => ({ path, type: "blob", size: files[path]!.length })),
      });
    }
    const contentMatch = url.match(/\/contents\/([^?]+)/);
    if (contentMatch) {
      const path = decodeURIComponent(contentMatch[1]!);
      const content = files[path];
      if (content === undefined) return jsonResponse({ message: "Not Found" }, 404);
      return jsonResponse({
        type: "file",
        encoding: "base64",
        content: btoa(content),
        size: content.length,
      });
    }
    return jsonResponse({ message: `unhandled ${url}` }, 500);
  }) as unknown as typeof fetch;

  const overlay = new VirtualOverlay();
  const cache = new RepoCache({ forceMemory: true });
  const api = new RepoApi({
    settings: { ...DEFAULT_SETTINGS, githubPat: "ghp_test" },
    fetchImpl,
    cache,
  });
  const workspace = new McpWorkspace({
    api,
    cache,
    overlay,
    context: { host: "github.com", owner: "acme", repo: "app", ref: "main" },
  });
  return { workspace, overlay, files, fetchImpl };
}

describe("glob matching", () => {
  it("supports **, *, and ? patterns", () => {
    expect(matchGlob("src/**/*.ts", "src/a.ts")).toBe(true);
    expect(matchGlob("src/**/*.ts", "src/nested/b.ts")).toBe(true);
    expect(matchGlob("*.md", "README.md")).toBe(true);
    expect(matchGlob("src/?.ts", "src/a.ts")).toBe(true);
    expect(matchGlob("src/*.ts", "lib/a.ts")).toBe(false);
  });
});

describe("unified diff", () => {
  it("emits a patch with context", () => {
    const patch = unifiedDiff("src/a.ts", "one\ntwo\nthree\n", "one\nTWO\nthree\n");
    expect(patch).toContain("--- a/src/a.ts");
    expect(patch).toContain("-two");
    expect(patch).toContain("+TWO");
  });
});

describe("MCP tool layer", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("lists MCP-compatible tools with JSON Schema definitions", () => {
    const { workspace } = createWorkspace();
    const tools = workspace.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["read", "write", "glob", "rg"]);
    expect(tools[0]?.inputSchema.required).toContain("path");
  });

  it("reads file slices from the repository API and then the cache", async () => {
    const { workspace, fetchImpl } = createWorkspace();
    const first = await workspace.callTool("read", { path: "src/a.ts", offset: 1, limit: 1 });
    expect(first.isError).toBeFalsy();
    expect(first.content[0]?.text).toContain("1| export const answer = 41;");
    const callsAfterFirst = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    const second = await workspace.callTool("read", { path: "src/a.ts" });
    expect(second.content[0]?.text).toContain("label = 'old'");
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsAfterFirst);
  });

  it("writes only to the virtual overlay and makes edits visible to read and rg", async () => {
    const { workspace, overlay } = createWorkspace();
    const written = await workspace.callTool("write", {
      path: "src/a.ts",
      old_string: "answer = 41",
      new_string: "answer = 42",
    });
    expect(written.isError).toBeFalsy();
    expect(written.content[0]?.text).toContain("GitHub was not modified");
    expect(written.content[0]?.text).toContain("+export const answer = 42;");

    const read = await workspace.callTool("read", { path: "src/a.ts" });
    expect(read.content[0]?.text).toContain("answer = 42");

    const search = await workspace.callTool("rg", { pattern: "answer = 42", literal: true });
    expect(search.content[0]?.text).toContain("src/a.ts:1:");

    const exported = overlay.exportPatch({
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
    });
    expect(exported?.patch).toContain("src/a.ts");
    expect(exported?.suggestions[0]?.markdown).toContain("```suggestion");
  });

  it("globs repository paths and virtually created files", async () => {
    const { workspace } = createWorkspace();
    await workspace.callTool("write", { path: "src/new.ts", content: "export const created = true;\n" });
    const globbed = await workspace.callTool("glob", { pattern: "src/**/*.ts" });
    expect(globbed.content[0]?.text).toContain("src/a.ts");
    expect(globbed.content[0]?.text).toContain("src/new.ts");
    expect(globbed.content[0]?.text).not.toContain("README.md");
  });

  it("reuses a cached branch SHA across reviews and refetches after TTL or clear", async () => {
    let now = 10_000;
    const files: Record<string, string> = {
      "src/a.ts": "export const answer = 41;\n",
    };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/commits/")) return jsonResponse({ sha: SHA });
      if (url.includes("/git/trees/")) {
        return jsonResponse({
          tree: Object.keys(files).map((path) => ({ path, type: "blob", size: files[path]!.length })),
        });
      }
      const contentMatch = url.match(/\/contents\/([^?]+)/);
      if (contentMatch) {
        const path = decodeURIComponent(contentMatch[1]!);
        const content = files[path];
        if (content === undefined) return jsonResponse({ message: "Not Found" }, 404);
        return jsonResponse({
          type: "file",
          encoding: "base64",
          content: btoa(content),
          size: content.length,
        });
      }
      return jsonResponse({ message: `unhandled ${url}` }, 500);
    }) as unknown as typeof fetch;

    const cache = new RepoCache({ forceMemory: true, refTtlMs: 60, now: () => now });
    const settings = { ...DEFAULT_SETTINGS, githubPat: "ghp_test" };
    const context = { host: "github.com", owner: "acme", repo: "app", ref: "main" };

    const first = new McpWorkspace({
      api: new RepoApi({ settings, fetchImpl, cache }),
      cache,
      overlay: new VirtualOverlay(),
      context,
    });
    const firstRead = await first.callTool("read", { path: "src/a.ts" });
    const firstGlob = await first.callTool("glob", { pattern: "src/**/*.ts" });
    expect(firstRead.isError).toBeFalsy();
    expect(firstGlob.isError).toBeFalsy();
    const callsAfterFirst = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);

    const second = new McpWorkspace({
      api: new RepoApi({ settings, fetchImpl, cache }),
      cache,
      overlay: new VirtualOverlay(),
      context,
    });
    const secondRead = await second.callTool("read", { path: "src/a.ts" });
    const secondGlob = await second.callTool("glob", { pattern: "src/**/*.ts" });
    expect(secondRead.content[0]?.text).toContain("answer = 41");
    expect(secondGlob.content[0]?.text).toContain("src/a.ts");
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsAfterFirst);

    now = 10_070;
    const third = new McpWorkspace({
      api: new RepoApi({ settings, fetchImpl, cache }),
      cache,
      overlay: new VirtualOverlay(),
      context,
    });
    await third.callTool("read", { path: "src/a.ts" });
    await third.callTool("glob", { pattern: "src/**/*.ts" });
    const callsAfterExpiry = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(callsAfterExpiry).toBeGreaterThan(callsAfterFirst);
    expect(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls
        .slice(callsAfterFirst)
        .some((call) => String(call[0]).includes("/commits/")),
    ).toBe(true);

    await cache.clear();
    const fourth = new McpWorkspace({
      api: new RepoApi({ settings, fetchImpl, cache }),
      cache,
      overlay: new VirtualOverlay(),
      context,
    });
    await fourth.callTool("read", { path: "src/a.ts" });
    await fourth.callTool("glob", { pattern: "src/**/*.ts" });
    const clearedCalls = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.slice(callsAfterExpiry);
    expect(clearedCalls.some((call) => String(call[0]).includes("/commits/"))).toBe(true);
    expect(clearedCalls.some((call) => String(call[0]).includes("/git/trees/"))).toBe(true);
    expect(clearedCalls.some((call) => String(call[0]).includes("/contents/"))).toBe(true);
  });

  it("searches with rg filters, context, and match budgets", async () => {
    const { workspace } = createWorkspace();
    const result = await workspace.callTool("rg", {
      pattern: "answer",
      glob: "src/**/*.ts",
      context: 1,
      max_matches: 5,
    });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain("src/a.ts");
    expect(result.content[0]?.text).toContain("src/b.ts");
    const structured = result.structuredContent as { matches: unknown[]; filesSearched: number };
    expect(structured.matches.length).toBeGreaterThan(0);
    expect(structured.filesSearched).toBeLessThanOrEqual(40);
  });
});
