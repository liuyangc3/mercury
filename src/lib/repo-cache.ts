import { REPO_CACHE_BRANCH_TTL_MS, REPO_CACHE_BUDGET_BYTES, REPO_CACHE_REF_TTL_MS } from "../shared/defaults";
import type { CacheStats } from "../shared/types";
import { cacheRepoKey, isCommitSha } from "./repo-context";

export type CacheKind = "tree" | "file" | "ref";

export interface CacheRecord {
  key: string;
  kind: CacheKind;
  host: string;
  owner: string;
  repo: string;
  ref: string;
  path?: string;
  payload: string;
  size: number;
  lastAccess: number;
  createdAt: number;
  immutable: boolean;
}

export interface RepoCacheOptions {
  budgetBytes?: number;
  branchTtlMs?: number;
  refTtlMs?: number;
  now?: () => number;
  forceMemory?: boolean;
}

interface CacheBackend {
  kind: "indexeddb" | "memory";
  get(key: string): Promise<CacheRecord | undefined>;
  set(record: CacheRecord): Promise<void>;
  delete(key: string): Promise<void>;
  list(): Promise<CacheRecord[]>;
  clear(): Promise<void>;
}

const DB_NAME = "mercury-repo-cache";
const STORE = "entries";
const DB_VERSION = 1;

export function treeCacheKey(host: string, owner: string, repo: string, shaOrRef: string): string {
  return `${cacheRepoKey(host, owner, repo, shaOrRef)}|tree`;
}

export function fileCacheKey(host: string, owner: string, repo: string, shaOrRef: string, path: string): string {
  return `${cacheRepoKey(host, owner, repo, shaOrRef)}|file|${path}`;
}

export function refCacheKey(host: string, owner: string, repo: string, ref: string): string {
  return `${cacheRepoKey(host, owner, repo, ref)}|ref`;
}

function isExpired(record: CacheRecord, now: number, ttlMs: number): boolean {
  if (record.immutable) return false;
  return now - record.createdAt > ttlMs;
}

class MemoryBackend implements CacheBackend {
  kind = "memory" as const;
  private readonly records = new Map<string, CacheRecord>();

  async get(key: string): Promise<CacheRecord | undefined> {
    return this.records.get(key);
  }

  async set(record: CacheRecord): Promise<void> {
    this.records.set(record.key, record);
  }

  async delete(key: string): Promise<void> {
    this.records.delete(key);
  }

  async list(): Promise<CacheRecord[]> {
    return [...this.records.values()];
  }

  async clear(): Promise<void> {
    this.records.clear();
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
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

class IndexedDbBackend implements CacheBackend {
  kind = "indexeddb" as const;

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await openDb();
    return db.transaction(STORE, mode).objectStore(STORE);
  }

  async get(key: string): Promise<CacheRecord | undefined> {
    const store = await this.store("readonly");
    return (await idbRequest(store.get(key))) as CacheRecord | undefined;
  }

  async set(record: CacheRecord): Promise<void> {
    const store = await this.store("readwrite");
    await idbRequest(store.put(record));
  }

  async delete(key: string): Promise<void> {
    const store = await this.store("readwrite");
    await idbRequest(store.delete(key));
  }

  async list(): Promise<CacheRecord[]> {
    const store = await this.store("readonly");
    return ((await idbRequest(store.getAll())) as CacheRecord[]) ?? [];
  }

  async clear(): Promise<void> {
    const store = await this.store("readwrite");
    await idbRequest(store.clear());
  }
}

export function indexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

async function createBackend(forceMemory: boolean): Promise<CacheBackend> {
  if (forceMemory || !indexedDbAvailable()) return new MemoryBackend();
  try {
    const backend = new IndexedDbBackend();
    await backend.list();
    return backend;
  } catch {
    return new MemoryBackend();
  }
}

export class RepoCache {
  private backendPromise: Promise<CacheBackend> | null = null;
  private hits = 0;
  private misses = 0;
  private readonly budgetBytes: number;
  private readonly branchTtlMs: number;
  private readonly refTtlMs: number;
  private readonly now: () => number;
  private readonly forceMemory: boolean;

  constructor(options: RepoCacheOptions = {}) {
    this.budgetBytes = options.budgetBytes ?? REPO_CACHE_BUDGET_BYTES;
    this.branchTtlMs = options.branchTtlMs ?? REPO_CACHE_BRANCH_TTL_MS;
    this.refTtlMs = options.refTtlMs ?? REPO_CACHE_REF_TTL_MS;
    this.now = options.now ?? (() => Date.now());
    this.forceMemory = options.forceMemory ?? false;
  }

  private ttlFor(record: CacheRecord): number {
    return record.kind === "ref" ? this.refTtlMs : this.branchTtlMs;
  }

  private backend(): Promise<CacheBackend> {
    if (!this.backendPromise) this.backendPromise = createBackend(this.forceMemory);
    return this.backendPromise;
  }

  private async evictIfNeeded(backend: CacheBackend, incomingSize: number): Promise<void> {
    const records = await backend.list();
    let total = records.reduce((sum, record) => sum + record.size, 0) + incomingSize;
    if (total <= this.budgetBytes) return;
    const ordered = [...records].sort((a, b) => a.lastAccess - b.lastAccess);
    for (const record of ordered) {
      if (total <= this.budgetBytes) break;
      await backend.delete(record.key);
      total -= record.size;
    }
  }

  async get(key: string): Promise<string | undefined> {
    const backend = await this.backend();
    const record = await backend.get(key);
    if (!record) {
      this.misses += 1;
      return undefined;
    }
    if (isExpired(record, this.now(), this.ttlFor(record))) {
      await backend.delete(key);
      this.misses += 1;
      return undefined;
    }
    record.lastAccess = this.now();
    await backend.set(record);
    this.hits += 1;
    return record.payload;
  }

  async set(input: {
    key: string;
    kind: CacheKind;
    host: string;
    owner: string;
    repo: string;
    ref: string;
    path?: string;
    payload: string;
  }): Promise<void> {
    const backend = await this.backend();
    const size = input.payload.length;
    const existing = await backend.get(input.key);
    await this.evictIfNeeded(backend, existing ? Math.max(0, size - existing.size) : size);
    const now = this.now();
    await backend.set({
      ...input,
      size,
      lastAccess: now,
      createdAt: now,
      immutable: input.kind !== "ref" && isCommitSha(input.ref),
    });
  }

  async invalidateRef(host: string, owner: string, repo: string, ref: string): Promise<void> {
    const backend = await this.backend();
    const prefix = `${cacheRepoKey(host, owner, repo, ref)}|`;
    const records = await backend.list();
    for (const record of records) {
      if (record.key.startsWith(prefix)) await backend.delete(record.key);
    }
  }

  async clear(): Promise<void> {
    const backend = await this.backend();
    await backend.clear();
    this.hits = 0;
    this.misses = 0;
  }

  async stats(): Promise<CacheStats> {
    const backend = await this.backend();
    const records = await backend.list();
    return {
      backend: backend.kind,
      entries: records.length,
      bytes: records.reduce((sum, record) => sum + record.size, 0),
      budgetBytes: this.budgetBytes,
      hits: this.hits,
      misses: this.misses,
    };
  }
}

export const repoCache = new RepoCache();
