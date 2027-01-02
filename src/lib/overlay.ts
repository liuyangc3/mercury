import { githubSuggestionBlock, unifiedDiff } from "./unified-diff";
import { overlayKey } from "./repo-context";
import type { RepoContext, VirtualPatchExport, VirtualPatchFile } from "../shared/types";

export interface OverlayWriteInput {
  path: string;
  content?: string;
  oldString?: string;
  newString?: string;
  replaceAll?: boolean;
  deleteFile?: boolean;
}

interface OverlayRecord {
  original: string | null;
  content: string;
  deleted: boolean;
}

export class VirtualOverlay {
  private readonly files = new Map<string, Map<string, OverlayRecord>>();

  private bucket(context: RepoContext, create = true): Map<string, OverlayRecord> {
    const key = overlayKey(context);
    let bucket = this.files.get(key);
    if (!bucket && !create) {
      const prefix = `${context.host}|${context.owner}/${context.repo}|`;
      for (const [existingKey, existing] of this.files.entries()) {
        if (existingKey.startsWith(prefix) && existing.size > 0) return existing;
      }
    }
    if (!bucket) {
      bucket = new Map();
      if (create) this.files.set(key, bucket);
    }
    return bucket;
  }

  has(context: RepoContext, path: string): boolean {
    return this.bucket(context, false).has(normalizePath(path));
  }

  read(context: RepoContext, path: string): OverlayRecord | undefined {
    return this.bucket(context, false).get(normalizePath(path));
  }

  list(context: RepoContext): VirtualPatchFile[] {
    return [...this.bucket(context, false).entries()].map(([path, record]) => ({
      path,
      original: record.original,
      content: record.content,
      deleted: record.deleted,
    }));
  }

  createdPaths(context: RepoContext): string[] {
    return this.list(context)
      .filter((file) => file.original === null && !file.deleted)
      .map((file) => file.path);
  }

  write(context: RepoContext, input: OverlayWriteInput, currentContent: string | null): VirtualPatchFile {
    const path = normalizePath(input.path);
    if (!path) throw new Error("write requires a file path.");
    const bucket = this.bucket(context);
    const existing = bucket.get(path);
    const original = existing ? existing.original : currentContent;
    const baseline = existing ? existing.content : (currentContent ?? "");

    if (input.deleteFile) {
      const record: OverlayRecord = { original, content: "", deleted: true };
      bucket.set(path, record);
      return { path, ...record };
    }

    let next = input.content;
    if (next === undefined) {
      if (typeof input.oldString !== "string" || typeof input.newString !== "string") {
        throw new Error("write requires content, or old_string and new_string.");
      }
      if (!baseline.includes(input.oldString)) {
        throw new Error(`old_string was not found in ${path}.`);
      }
      next = input.replaceAll
        ? baseline.split(input.oldString).join(input.newString)
        : baseline.replace(input.oldString, input.newString);
    }

    const record: OverlayRecord = { original, content: next, deleted: false };
    bucket.set(path, record);
    return { path, ...record };
  }

  exportPatch(context: RepoContext): VirtualPatchExport | null {
    const files = this.list(context);
    if (files.length === 0) return null;
    const chunks: string[] = [];
    const suggestions: Array<{ path: string; markdown: string }> = [];

    for (const file of files) {
      if (file.deleted) {
        chunks.push(unifiedDiff(file.path, file.original ?? "", ""));
        continue;
      }
      chunks.push(unifiedDiff(file.path, file.original ?? "", file.content));
      suggestions.push({ path: file.path, markdown: githubSuggestionBlock(file.content) });
    }

    const patch = chunks.filter(Boolean).join("\n");
    return {
      host: context.host,
      owner: context.owner,
      repo: context.repo,
      ref: context.sha || context.ref || "HEAD",
      patch,
      files,
      suggestions,
    };
  }

  clear(context?: Partial<RepoContext>): void {
    if (!context?.host || !context.owner || !context.repo) {
      this.files.clear();
      return;
    }
    const prefix = `${context.host}|${context.owner}/${context.repo}|`;
    for (const key of [...this.files.keys()]) {
      if (key.startsWith(prefix) && (!context.ref || key.endsWith(`|${context.ref}`))) {
        this.files.delete(key);
      }
    }
  }

  snapshot(): OverlaySnapshot {
    const next: OverlaySnapshot = {};
    for (const [key, bucket] of this.files.entries()) {
      if (bucket.size === 0) continue;
      const files: Record<string, OverlayRecordSnapshot> = {};
      for (const [path, record] of bucket.entries()) {
        files[path] = { original: record.original, content: record.content, deleted: record.deleted };
      }
      next[key] = files;
    }
    return next;
  }

  restore(snapshot: OverlaySnapshot | null | undefined): void {
    this.files.clear();
    if (!snapshot) return;
    for (const [key, files] of Object.entries(snapshot)) {
      const bucket = new Map<string, OverlayRecord>();
      for (const [path, record] of Object.entries(files ?? {})) {
        bucket.set(path, {
          original: record.original ?? null,
          content: typeof record.content === "string" ? record.content : "",
          deleted: Boolean(record.deleted),
        });
      }
      if (bucket.size > 0) this.files.set(key, bucket);
    }
  }

  isEmpty(): boolean {
    for (const bucket of this.files.values()) {
      if (bucket.size > 0) return false;
    }
    return true;
  }
}

export interface OverlayRecordSnapshot {
  original: string | null;
  content: string;
  deleted: boolean;
}

export type OverlaySnapshot = Record<string, Record<string, OverlayRecordSnapshot>>;

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

export const sessionOverlay = new VirtualOverlay();
