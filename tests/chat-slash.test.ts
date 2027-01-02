import { describe, expect, it } from "vitest";
import { ChatStore } from "../src/lib/chat-store";
import { handleSlashCommand } from "../src/background/chat";
import {
  formatContextReport,
  matchSlashCommands,
  parseSlashCommand,
  titleFromPrompt,
} from "../src/lib/chat-slash";
import { VirtualOverlay } from "../src/lib/overlay";

describe("slash commands", () => {
  it("parses and autocompletes supported commands", () => {
    expect(parseSlashCommand("/new")).toEqual({ command: "/new", args: "" });
    expect(parseSlashCommand("/clear now")).toEqual({ command: "/clear", args: "now" });
    expect(parseSlashCommand("/unknown")).toBeNull();
    expect(matchSlashCommands("/").map((item) => item.name)).toEqual(["/new", "/clear", "/context", "/patch"]);
    expect(matchSlashCommands("/c").map((item) => item.name)).toEqual(["/clear", "/context"]);
    expect(titleFromPrompt("Explain the cache layer in detail please")).toBe("Explain the cache layer in detail please");
  });

  it("creates a thread, clears state, reports context, and exports patches", async () => {
    const store = new ChatStore({ forceMemory: true });
    await store.clear();
    const thread = await store.createThread({
      context: { host: "github.com", owner: "acme", repo: "app", ref: "main", pullNumber: "7" },
    });

    const created = await handleSlashCommand(thread, "/new", store);
    expect(created?.created?.id).toBeTruthy();
    expect(created?.created?.id).not.toBe(thread.id);

    const overlay = new VirtualOverlay();
    overlay.write(thread.context!, { path: "README.md", content: "hello mercury\n" }, "hello\n");
    const withPatch = await store.saveThread({
      ...thread,
      messages: [{ id: "m1", role: "user", content: "hi", createdAt: 1 }],
      overlay: overlay.snapshot(),
    });

    const cleared = await handleSlashCommand(withPatch, "/clear", store);
    expect(cleared?.thread.messages).toEqual([]);
    expect(cleared?.thread.overlay).toEqual({});

    const context = await handleSlashCommand(thread, "/context", store);
    expect(context?.reply).toContain("github.com");
    expect(context?.reply).toContain("acme/app@main");
    expect(context?.reply).toContain("PR #7");
    expect(context?.reply).toContain("Cache:");

    const patched = await store.saveThread({ ...thread, overlay: overlay.snapshot() });
    const patch = await handleSlashCommand(patched, "/patch", store);
    expect(patch?.reply).toContain("README.md");
    expect(patch?.reply).toContain("hello mercury");
  });

  it("formats cache stats in the context report", () => {
    const text = formatContextReport(
      { host: "github.com", owner: "acme", repo: "app", ref: "dev" },
      { backend: "memory", entries: 2, bytes: 10, budgetBytes: 100, hits: 1, misses: 3 },
    );
    expect(text).toContain("acme/app@dev");
    expect(text).toContain("2 entries");
  });
});
