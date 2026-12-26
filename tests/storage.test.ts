import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";
import { normalizeSettings, patForHost } from "../src/shared/storage";

describe("settings compatibility", () => {
  it("fills new GitHub and MCP defaults without dropping stored values", () => {
    const settings = normalizeSettings({
      apiKey: "sk-old",
      ghesHosts: ["git.company.com"],
    });
    expect(settings.apiKey).toBe("sk-old");
    expect(settings.ghesHosts).toEqual(["git.company.com"]);
    expect(settings.githubPat).toBe("");
    expect(settings.githubPats).toEqual({});
    expect(settings.mcpContextEnabled).toBe(true);
    expect(settings.provider).toBe(DEFAULT_SETTINGS.provider);
  });

  it("resolves a global github.com PAT and per-host GHES tokens", () => {
    const settings = normalizeSettings({
      githubPat: "ghp_global",
      githubPats: { "git.company.com": "ghes_token" },
    });
    expect(patForHost(settings, "github.com")).toBe("ghp_global");
    expect(patForHost(settings, "www.github.com")).toBe("ghp_global");
    expect(patForHost(settings, "git.company.com")).toBe("ghes_token");
    expect(patForHost(settings, "other.example")).toBe("");
  });
});
