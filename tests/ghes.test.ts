import { describe, expect, it } from "vitest";
import {
  ghesOriginPatterns,
  ghesScriptId,
  isGithubHost,
  normalizeGhesHost,
  parseGithubLocation,
} from "../src/lib/ghes";

describe("GHES URL normalization", () => {
  it("strips protocol, path, and trailing dots", () => {
    expect(normalizeGhesHost("https://git.company.com/github")).toBe("git.company.com");
    expect(normalizeGhesHost("HTTP://Git.Company.COM/")).toBe("git.company.com");
    expect(normalizeGhesHost("git.company.com.")).toBe("git.company.com");
  });

  it("keeps a custom port", () => {
    expect(normalizeGhesHost("https://github.internal:8443/login")).toBe("github.internal:8443");
  });

  it("accepts localhost and IPv4 lab hosts", () => {
    expect(normalizeGhesHost("http://localhost:3000")).toBe("localhost:3000");
    expect(normalizeGhesHost("10.0.0.8")).toBe("10.0.0.8");
  });

  it("rejects github.com and invalid hosts", () => {
    expect(() => normalizeGhesHost("github.com")).toThrow(/already enabled/);
    expect(() => normalizeGhesHost("not a host")).toThrow(/not a valid hostname/);
    expect(() => normalizeGhesHost("")).toThrow(/hostname/);
  });

  it("builds match patterns and script ids", () => {
    expect(ghesOriginPatterns("https://git.company.com/")).toEqual([
      "https://git.company.com/*",
      "http://git.company.com/*",
    ]);
    expect(ghesScriptId("git.company.com")).toBe("nit-ai-ghes-git-company-com");
  });

  it("recognizes github.com and configured GHES hosts", () => {
    expect(isGithubHost("github.com")).toBe(true);
    expect(isGithubHost("git.company.com", ["git.company.com"])).toBe(true);
    expect(isGithubHost("example.com", ["git.company.com"])).toBe(false);
  });

  it("matches port-qualified GHES hosts and rejects other hosts", () => {
    expect(isGithubHost("127.0.0.1:37779", ["127.0.0.1:37779"])).toBe(true);
    expect(isGithubHost("ghes.internal:8443", ["ghes.internal:8443"])).toBe(true);
    expect(isGithubHost("127.0.0.1", ["127.0.0.1:37779"])).toBe(false);
    expect(isGithubHost("ghes.internal:8443", ["ghes.internal"])).toBe(true);
    expect(isGithubHost("example.com:8443", ["ghes.internal:8443"])).toBe(false);
  });

  it("parses PR file and blob locations", () => {
    expect(parseGithubLocation("https://github.com/acme/app/pull/12/files").kind).toBe("pr-files");
    expect(parseGithubLocation("https://git.company.com/acme/app/blob/main/src/a.ts")).toMatchObject({
      kind: "blob",
      path: "src/a.ts",
      ref: "main",
    });
    expect(parseGithubLocation("https://github.com/acme/app/tree/main/src")).toMatchObject({
      kind: "tree",
      ref: "main",
      path: "src",
    });
  });
});
