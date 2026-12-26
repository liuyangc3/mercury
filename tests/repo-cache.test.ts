import { describe, expect, it } from "vitest";
import { fileCacheKey, refCacheKey, RepoCache, treeCacheKey } from "../src/lib/repo-cache";

describe("repository cache", () => {
  it("keys entries by host, owner/repo, and sha/ref", async () => {
    const cache = new RepoCache({ forceMemory: true });
    const treeKey = treeCacheKey("github.com", "acme", "app", "main");
    const fileKey = fileCacheKey("github.com", "acme", "app", "abc1234", "src/a.ts");
    expect(treeKey).toBe("github.com|acme/app|main|tree");
    expect(fileKey).toBe("github.com|acme/app|abc1234|file|src/a.ts");

    await cache.set({
      key: treeKey,
      kind: "tree",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      payload: "[]",
    });
    expect(await cache.get(treeKey)).toBe("[]");
    expect(await cache.get(fileKey)).toBeUndefined();
  });

  it("expires mutable branch refs and keeps commit SHAs until eviction", async () => {
    let now = 1_000;
    const cache = new RepoCache({ forceMemory: true, branchTtlMs: 50, now: () => now });
    await cache.set({
      key: treeCacheKey("github.com", "acme", "app", "main"),
      kind: "tree",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      payload: "branch",
    });
    await cache.set({
      key: treeCacheKey("github.com", "acme", "app", "a".repeat(40)),
      kind: "tree",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "a".repeat(40),
      payload: "sha",
    });

    now = 1_080;
    expect(await cache.get(treeCacheKey("github.com", "acme", "app", "main"))).toBeUndefined();
    expect(await cache.get(treeCacheKey("github.com", "acme", "app", "a".repeat(40)))).toBe("sha");
  });

  it("evicts least-recently-used entries when the budget is exceeded", async () => {
    let now = 1;
    const cache = new RepoCache({ forceMemory: true, budgetBytes: 10, now: () => now });
    await cache.set({
      key: "a",
      kind: "file",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      payload: "12345",
    });
    now = 2;
    await cache.set({
      key: "b",
      kind: "file",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      payload: "12345",
    });
    now = 3;
    expect(await cache.get("a")).toBe("12345");
    now = 4;
    await cache.set({
      key: "c",
      kind: "file",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      payload: "12345",
    });
    expect(await cache.get("b")).toBeUndefined();
    expect(await cache.get("a")).toBe("12345");
    expect(await cache.get("c")).toBe("12345");
  });

  it("invalidates a ref and clears the whole cache", async () => {
    const cache = new RepoCache({ forceMemory: true });
    await cache.set({
      key: fileCacheKey("github.com", "acme", "app", "main", "a.ts"),
      kind: "file",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      path: "a.ts",
      payload: "one",
    });
    await cache.set({
      key: fileCacheKey("github.com", "acme", "app", "dev", "a.ts"),
      kind: "file",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "dev",
      path: "a.ts",
      payload: "two",
    });
    await cache.invalidateRef("github.com", "acme", "app", "main");
    expect(await cache.get(fileCacheKey("github.com", "acme", "app", "main", "a.ts"))).toBeUndefined();
    expect(await cache.get(fileCacheKey("github.com", "acme", "app", "dev", "a.ts"))).toBe("two");
    await cache.clear();
    const stats = await cache.stats();
    expect(stats.entries).toBe(0);
    expect(stats.backend).toBe("memory");
  });

  it("expires ref to SHA mappings on the short ref TTL", async () => {
    let now = 1_000;
    const cache = new RepoCache({ forceMemory: true, refTtlMs: 60, now: () => now });
    const key = refCacheKey("github.com", "acme", "app", "main");
    expect(key).toBe("github.com|acme/app|main|ref");
    await cache.set({
      key,
      kind: "ref",
      host: "github.com",
      owner: "acme",
      repo: "app",
      ref: "main",
      payload: "a".repeat(40),
    });
    expect(await cache.get(key)).toBe("a".repeat(40));
    now = 1_070;
    expect(await cache.get(key)).toBeUndefined();
  });

  it("falls back to memory when IndexedDB is unavailable", async () => {
    const cache = new RepoCache({ forceMemory: true });
    const stats = await cache.stats();
    expect(stats.backend).toBe("memory");
    expect(stats.budgetBytes).toBe(50 * 1024 * 1024);
  });
});
