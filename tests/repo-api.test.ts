import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyRepoHttpError,
  githubApiBase,
  looksBinary,
  RepoApi,
  RepoApiError,
} from "../src/lib/repo-api";
import { parseRepoSpec, resolveRepoContextFromUrl } from "../src/lib/repo-context";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";
import type { Settings } from "../src/shared/types";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function settings(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...patch };
}

describe("repository context and GitHub API helpers", () => {
  it("resolves blob, tree, and pull request URLs", () => {
    expect(resolveRepoContextFromUrl("https://github.com/acme/app/blob/main/src/a.ts")).toMatchObject({
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      path: "src/a.ts",
    });
    expect(resolveRepoContextFromUrl("https://git.company.com/acme/app/tree/dev")).toMatchObject({
      host: "git.company.com",
      owner: "acme",
      repo: "app",
      ref: "dev",
    });
    expect(resolveRepoContextFromUrl("https://github.com/acme/app/pull/12/files")).toMatchObject({
      owner: "acme",
      repo: "app",
      pullNumber: "12",
    });
  });

  it("parses explicit owner/repo@ref specs including GHES hosts", () => {
    expect(parseRepoSpec("acme/tools@v2")).toEqual({
      host: "github.com",
      owner: "acme",
      repo: "tools",
      ref: "v2",
    });
    expect(parseRepoSpec("git.company.com/acme/tools@abc1234", "github.com")).toMatchObject({
      host: "git.company.com",
      owner: "acme",
      repo: "tools",
      ref: "abc1234",
    });
  });

  it("uses the public GitHub API and GHES /api/v3 bases", () => {
    expect(githubApiBase("github.com")).toBe("https://api.github.com");
    expect(githubApiBase("git.company.com")).toBe("https://git.company.com/api/v3");
  });
});

describe("hybrid GitHub repository API", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("calls globalThis.fetch without binding this to the RepoApi instance", async () => {
    const originalFetch = globalThis.fetch;
    const fetchStub = function (this: unknown, input: RequestInfo | URL) {
      if (this !== globalThis && this !== undefined) {
        throw new TypeError("Illegal invocation");
      }
      const url = String(input);
      if (url.includes("/commits/main")) {
        return Promise.resolve(jsonResponse({ sha: "a".repeat(40) }));
      }
      return Promise.resolve(jsonResponse({ message: "missing" }, 404));
    } as typeof fetch;

    vi.stubGlobal("fetch", fetchStub);
    try {
      const api = new RepoApi({ settings: settings({ githubPat: "ghp_test" }) });
      const resolved = await api.resolveRepo({ host: "github.com", owner: "acme", repo: "app", ref: "main" });
      expect(resolved.sha).toBe("a".repeat(40));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses a PAT against the REST tree and contents endpoints", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer ghp_test");
      if (url.includes("/commits/main")) return jsonResponse({ sha: "a".repeat(40) });
      if (url.includes("/git/trees/")) {
        return jsonResponse({
          tree: [
            { path: "src/a.ts", type: "blob", size: 12, sha: "b".repeat(40) },
            { path: "src", type: "tree" },
          ],
        });
      }
      if (url.includes("/contents/src/a.ts")) {
        return jsonResponse({
          type: "file",
          encoding: "base64",
          content: btoa("export const a = 1;\n"),
          size: 20,
          sha: "c".repeat(40),
        });
      }
      return jsonResponse({ message: "missing" }, 404);
    }) as unknown as typeof fetch;

    const api = new RepoApi({ settings: settings({ githubPat: "ghp_test" }), fetchImpl });
    const resolved = await api.resolveRepo({ host: "github.com", owner: "acme", repo: "app", ref: "main" });
    expect(resolved.sha).toBe("a".repeat(40));
    const tree = await api.getTree("github.com", "acme", "app", resolved.sha);
    expect(tree.map((entry) => entry.path)).toContain("src/a.ts");
    const file = await api.getFile("github.com", "acme", "app", resolved.sha, "src/a.ts");
    expect(file.content).toContain("export const a = 1;");
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("talks to GHES through /api/v3 when a per-host PAT is configured", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url.startsWith("https://git.company.com/api/v3/")).toBe(true);
      if (url.includes("/commits/")) return jsonResponse({ sha: "d".repeat(40) });
      return jsonResponse({ default_branch: "main" });
    }) as unknown as typeof fetch;

    const api = new RepoApi({
      settings: settings({ githubPats: { "git.company.com": "ghes-token" } }),
      fetchImpl,
    });
    const resolved = await api.resolveRepo({ host: "git.company.com", owner: "acme", repo: "app" });
    expect(resolved.ref).toBe("main");
    expect(resolved.sha).toBe("d".repeat(40));
  });

  it("falls back to the signed-in session when public REST returns 404", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://api.github.com/")) return jsonResponse({ message: "Not Found" }, 404);
      return jsonResponse({ message: "unexpected" }, 500);
    }) as unknown as typeof fetch;

    const sessionFetch = vi.fn(async (url: string) => {
      if (url.includes("/commits/main")) {
        return { ok: true, status: 200, body: `<a href="/acme/app/commit/${"e".repeat(40)}">commit</a>` };
      }
      if (url.includes("/tree-list/")) {
        return { ok: true, status: 200, body: JSON.stringify({ paths: ["README.md", "src/a.ts"] }) };
      }
      if (url.includes("/raw/")) {
        return { ok: true, status: 200, body: "hello from session\n", contentType: "text/plain" };
      }
      return { ok: false, status: 404, body: "missing" };
    });

    const api = new RepoApi({ settings: settings(), fetchImpl, sessionFetch });
    const sha = (await api.resolveRepo({ host: "github.com", owner: "acme", repo: "app", ref: "main" })).sha;
    expect(sha).toBe("e".repeat(40));
    const tree = await api.getTree("github.com", "acme", "app", "main");
    expect(tree.map((entry) => entry.path)).toEqual(["README.md", "src/a.ts"]);
    const file = await api.getFile("github.com", "acme", "app", "main", "src/a.ts");
    expect(file.content).toContain("hello from session");
  });

  it("classifies 401, 403, 404, rate limits, binary files, and oversized files", async () => {
    expect(classifyRepoHttpError(401, "bad creds").code).toBe("unauthorized");
    expect(classifyRepoHttpError(403, "nope").code).toBe("forbidden");
    expect(classifyRepoHttpError(404, "missing").code).toBe("not_found");
    expect(classifyRepoHttpError(403, "API rate limit exceeded", "0").code).toBe("rate_limit");
    expect(classifyRepoHttpError(429, "slow down").code).toBe("rate_limit");
    expect(looksBinary(new Uint8Array([0, 1, 2, 3]))).toBe(true);

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("big.bin")) {
        return jsonResponse({ type: "file", encoding: "base64", content: btoa("abc"), size: 2_000_000 });
      }
      if (url.includes("image.png")) {
        return jsonResponse({
          type: "file",
          encoding: "base64",
          content: btoa(String.fromCharCode(0, 1, 2, 3, 4)),
          size: 5,
        });
      }
      return jsonResponse({ message: "Not Found" }, 404);
    }) as unknown as typeof fetch;

    const api = new RepoApi({ settings: settings({ githubPat: "ghp_test" }), fetchImpl });
    await expect(api.getFile("github.com", "acme", "app", "main", "missing.ts")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(api.getFile("github.com", "acme", "app", "main", "big.bin")).rejects.toBeInstanceOf(RepoApiError);
    await expect(api.getFile("github.com", "acme", "app", "main", "big.bin")).rejects.toMatchObject({
      code: "too_large",
    });
    await expect(api.getFile("github.com", "acme", "app", "main", "image.png")).rejects.toMatchObject({
      code: "binary",
    });
  });
});
