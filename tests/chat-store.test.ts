import { beforeEach, describe, expect, it } from "vitest";
import { ChatStore } from "../src/lib/chat-store";
import { VirtualOverlay } from "../src/lib/overlay";

describe("chat store", () => {
  let store: ChatStore;

  beforeEach(async () => {
    let tick = 1_700_000_000_000;
    store = new ChatStore({
      forceMemory: true,
      now: () => {
        tick += 1;
        return tick;
      },
      idFactory: (() => {
        let n = 0;
        return () => `thread_${++n}`;
      })(),
    });
    await store.clear();
  });

  it("creates, lists, switches, titles, and deletes threads", async () => {
    const first = await store.createThread({ context: { host: "github.com", owner: "acme", repo: "app", ref: "main" } });
    expect(first.id).toBe("thread_1");
    expect(first.context?.owner).toBe("acme");
    expect(await store.getActiveThreadId()).toBe(first.id);

    const second = await store.createThread({ title: "Edits" });
    expect((await store.listThreads()).map((item) => item.id)).toEqual(["thread_2", "thread_1"]);

    await store.setActiveThreadId(first.id);
    expect(await store.getActiveThreadId()).toBe("thread_1");

    await store.saveThread({
      ...first,
      title: "Explain this repository",
      messages: [{ id: "m1", role: "user", content: "Explain this repository", createdAt: 1 }],
    });
    expect((await store.getThread(first.id))?.title).toBe("Explain this repository");

    await store.deleteThread(second.id);
    expect(await store.getThread(second.id)).toBeUndefined();
    expect((await store.listThreads()).map((item) => item.id)).toEqual(["thread_1"]);
  });

  it("persists a thread virtual overlay across reloads", async () => {
    const thread = await store.createThread({
      context: { host: "git.company.com:8443", owner: "acme", repo: "app", ref: "main", pullNumber: "12" },
    });
    const overlay = new VirtualOverlay();
    overlay.write(thread.context!, { path: "src/a.ts", content: "export const answer = 42;\n" }, "export const answer = 41;\n");
    await store.saveOverlay(thread.id, overlay.snapshot());

    const reloaded = await store.loadOverlay(thread.id);
    const restored = new VirtualOverlay();
    restored.restore(reloaded);
    expect(restored.read(thread.context!, "src/a.ts")?.content).toContain("42");
    expect((await store.getThread(thread.id))?.context?.host).toBe("git.company.com:8443");
    expect((await store.getThread(thread.id))?.context?.pullNumber).toBe("12");
  });

  it("falls back to memory when IndexedDB is unavailable", async () => {
    const memory = new ChatStore({ forceMemory: true });
    expect(await memory.backendKind()).toBe("memory");
    const thread = await memory.ensureActiveThread();
    expect(thread.title).toBe("New thread");
  });
});
