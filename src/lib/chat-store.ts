import type { ChatThread, ChatThreadSummary, RepoContext } from "../shared/types";
import type { OverlaySnapshot } from "./overlay";

export interface ChatStoreOptions {
  forceMemory?: boolean;
  now?: () => number;
  idFactory?: () => string;
}

interface ChatBackend {
  kind: "indexeddb" | "memory";
  get(id: string): Promise<ChatThread | undefined>;
  set(thread: ChatThread): Promise<void>;
  delete(id: string): Promise<void>;
  list(): Promise<ChatThread[]>;
  getMeta(key: string): Promise<string | undefined>;
  setMeta(key: string, value: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = "mercury-chat";
const THREADS = "threads";
const META = "meta";
const DB_VERSION = 1;
const ACTIVE_KEY = "activeThreadId";

function defaultId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `thread_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function emptyThread(partial: Partial<ChatThread> & { id: string; now: number }): ChatThread {
  return {
    id: partial.id,
    title: partial.title ?? "New thread",
    createdAt: partial.createdAt ?? partial.now,
    updatedAt: partial.updatedAt ?? partial.now,
    context: partial.context ?? null,
    messages: partial.messages ?? [],
    overlay: partial.overlay ?? {},
    toolsEnabled: partial.toolsEnabled ?? Boolean(partial.context),
  };
}

class MemoryChatBackend implements ChatBackend {
  kind = "memory" as const;
  private readonly threads = new Map<string, ChatThread>();
  private readonly meta = new Map<string, string>();

  async get(id: string): Promise<ChatThread | undefined> {
    const thread = this.threads.get(id);
    return thread ? structuredClone(thread) : undefined;
  }

  async set(thread: ChatThread): Promise<void> {
    this.threads.set(thread.id, structuredClone(thread));
  }

  async delete(id: string): Promise<void> {
    this.threads.delete(id);
  }

  async list(): Promise<ChatThread[]> {
    return [...this.threads.values()].map((thread) => structuredClone(thread));
  }

  async getMeta(key: string): Promise<string | undefined> {
    return this.meta.get(key);
  }

  async setMeta(key: string, value: string): Promise<void> {
    this.meta.set(key, value);
  }

  async clear(): Promise<void> {
    this.threads.clear();
    this.meta.clear();
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(THREADS)) db.createObjectStore(THREADS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

class IndexedDbChatBackend implements ChatBackend {
  kind = "indexeddb" as const;

  private async store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await openDb();
    return db.transaction(name, mode).objectStore(name);
  }

  async get(id: string): Promise<ChatThread | undefined> {
    const store = await this.store(THREADS, "readonly");
    return (await idbRequest(store.get(id))) as ChatThread | undefined;
  }

  async set(thread: ChatThread): Promise<void> {
    const store = await this.store(THREADS, "readwrite");
    await idbRequest(store.put(thread));
  }

  async delete(id: string): Promise<void> {
    const store = await this.store(THREADS, "readwrite");
    await idbRequest(store.delete(id));
  }

  async list(): Promise<ChatThread[]> {
    const store = await this.store(THREADS, "readonly");
    return ((await idbRequest(store.getAll())) as ChatThread[]) ?? [];
  }

  async getMeta(key: string): Promise<string | undefined> {
    const store = await this.store(META, "readonly");
    const record = (await idbRequest(store.get(key))) as { key: string; value: string } | undefined;
    return record?.value;
  }

  async setMeta(key: string, value: string): Promise<void> {
    const store = await this.store(META, "readwrite");
    await idbRequest(store.put({ key, value }));
  }

  async clear(): Promise<void> {
    const threads = await this.store(THREADS, "readwrite");
    await idbRequest(threads.clear());
    const meta = await this.store(META, "readwrite");
    await idbRequest(meta.clear());
  }
}

export function indexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

async function createBackend(forceMemory: boolean): Promise<ChatBackend> {
  if (forceMemory || !indexedDbAvailable()) return new MemoryChatBackend();
  try {
    const backend = new IndexedDbChatBackend();
    await backend.list();
    return backend;
  } catch {
    return new MemoryChatBackend();
  }
}

function summarize(thread: ChatThread): ChatThreadSummary {
  return {
    id: thread.id,
    title: thread.title,
    updatedAt: thread.updatedAt,
    context: thread.context,
  };
}

export class ChatStore {
  private backendPromise: Promise<ChatBackend> | null = null;
  private readonly forceMemory: boolean;
  private readonly now: () => number;
  private readonly idFactory: () => string;

  constructor(options: ChatStoreOptions = {}) {
    this.forceMemory = options.forceMemory ?? false;
    this.now = options.now ?? (() => Date.now());
    this.idFactory = options.idFactory ?? defaultId;
  }

  private backend(): Promise<ChatBackend> {
    if (!this.backendPromise) this.backendPromise = createBackend(this.forceMemory);
    return this.backendPromise;
  }

  async backendKind(): Promise<"indexeddb" | "memory"> {
    return (await this.backend()).kind;
  }

  async listThreads(): Promise<ChatThreadSummary[]> {
    const threads = await (await this.backend()).list();
    return threads.sort((a, b) => b.updatedAt - a.updatedAt).map(summarize);
  }

  async getThread(id: string): Promise<ChatThread | undefined> {
    return (await this.backend()).get(id);
  }

  async getActiveThreadId(): Promise<string | undefined> {
    return (await this.backend()).getMeta(ACTIVE_KEY);
  }

  async setActiveThreadId(id: string): Promise<void> {
    await (await this.backend()).setMeta(ACTIVE_KEY, id);
  }

  async createThread(input: { title?: string; context?: RepoContext | null } = {}): Promise<ChatThread> {
    const now = this.now();
    const thread = emptyThread({
      id: this.idFactory(),
      now,
      title: input.title,
      context: input.context ?? null,
      toolsEnabled: Boolean(input.context),
    });
    const backend = await this.backend();
    await backend.set(thread);
    await backend.setMeta(ACTIVE_KEY, thread.id);
    return thread;
  }

  async saveThread(thread: ChatThread): Promise<ChatThread> {
    const next = { ...thread, updatedAt: this.now() };
    await (await this.backend()).set(next);
    return next;
  }

  async deleteThread(id: string): Promise<void> {
    const backend = await this.backend();
    await backend.delete(id);
    const active = await backend.getMeta(ACTIVE_KEY);
    if (active === id) {
      const remaining = (await backend.list()).sort((a, b) => b.updatedAt - a.updatedAt);
      if (remaining[0]) await backend.setMeta(ACTIVE_KEY, remaining[0].id);
      else await backend.setMeta(ACTIVE_KEY, "");
    }
  }

  async saveOverlay(threadId: string, overlay: OverlaySnapshot): Promise<ChatThread | undefined> {
    const thread = await this.getThread(threadId);
    if (!thread) return undefined;
    return this.saveThread({ ...thread, overlay });
  }

  async loadOverlay(threadId: string): Promise<OverlaySnapshot> {
    const thread = await this.getThread(threadId);
    return thread?.overlay ?? {};
  }

  async ensureActiveThread(context?: RepoContext | null): Promise<ChatThread> {
    const backend = await this.backend();
    const activeId = await backend.getMeta(ACTIVE_KEY);
    if (activeId) {
      const existing = await backend.get(activeId);
      if (existing) return existing;
    }
    const listed = (await backend.list()).sort((a, b) => b.updatedAt - a.updatedAt);
    if (listed[0]) {
      await backend.setMeta(ACTIVE_KEY, listed[0].id);
      return listed[0];
    }
    return this.createThread({ context: context ?? null });
  }

  async clear(): Promise<void> {
    await (await this.backend()).clear();
  }
}

export const chatStore = new ChatStore();
