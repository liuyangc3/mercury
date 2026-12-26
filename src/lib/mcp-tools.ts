import { MAX_TOOL_RESULT_CHARS } from "../shared/defaults";
import type { RepoContext } from "../shared/types";
import { filterByGlob, matchGlob } from "./glob";
import { normalizePath, VirtualOverlay } from "./overlay";
import { RepoApi, RepoApiError, type ResolvedRepo, type TreeEntry } from "./repo-api";
import { fileCacheKey, RepoCache, treeCacheKey } from "./repo-cache";

export interface JsonSchema {
  type: string;
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  description?: string;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  structuredContent?: unknown;
}

export interface McpWorkspaceOptions {
  api: RepoApi;
  cache: RepoCache;
  overlay: VirtualOverlay;
  context: RepoContext;
  maxFileBytes?: number;
  searchConcurrency?: number;
  maxSearchFiles?: number;
  maxSearchMatches?: number;
}

interface CachedTree {
  resolved: ResolvedRepo;
  entries: TreeEntry[];
}

function textResult(text: string, structured?: unknown, isError = false): McpToolResult {
  const clipped = text.length > MAX_TOOL_RESULT_CHARS ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n\n[truncated]` : text;
  return {
    content: [{ type: "text", text: clipped }],
    isError,
    structuredContent: structured,
  };
}

function errorResult(error: unknown): McpToolResult {
  const message = error instanceof Error ? error.message : "Tool failed.";
  const code = error instanceof RepoApiError ? error.code : "tool_error";
  return textResult(JSON.stringify({ error: code, message }), { error: code, message }, true);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  async function run(): Promise<void> {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current]!);
    }
  }
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, () => run());
  await Promise.all(workers);
  return results;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "read",
    description:
      "Read a repository file. Checks the virtual patch overlay first, then the local cache, then GitHub. Optional offset/limit are 1-based line numbers. Optional repo is owner/repo@ref for cross-repo reads.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path within the repository." },
        offset: { type: "number", description: "1-based start line." },
        limit: { type: "number", description: "Maximum number of lines to return." },
        repo: { type: "string", description: "Optional owner/repo or owner/repo@ref." },
        ref: { type: "string", description: "Optional branch, tag, or commit SHA." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "write",
    description:
      "Propose a local virtual edit. Never mutates GitHub. Writes into the session overlay so later read/rg calls see the change. Provide content for a full-file write, or old_string and new_string for a replacement.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
        old_string: { type: "string" },
        new_string: { type: "string" },
        replace_all: { type: "boolean" },
        delete: { type: "boolean" },
        repo: { type: "string" },
        ref: { type: "string" },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "glob",
    description: "Match repository file paths with a glob pattern such as src/**/*.ts. Includes virtually created files.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string", description: "Optional directory prefix." },
        repo: { type: "string" },
        ref: { type: "string" },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
  {
    name: "rg",
    description:
      "Search repository files with a regex or literal pattern. Searches the virtual overlay and cached files, and fetches candidate files on demand within budget limits.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        glob: { type: "string" },
        path: { type: "string" },
        case_sensitive: { type: "boolean" },
        literal: { type: "boolean" },
        context: { type: "number" },
        max_matches: { type: "number" },
        max_files: { type: "number" },
        repo: { type: "string" },
        ref: { type: "string" },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
];

export class McpWorkspace {
  private readonly api: RepoApi;
  private readonly cache: RepoCache;
  private readonly overlay: VirtualOverlay;
  private readonly context: RepoContext;
  private readonly searchConcurrency: number;
  private readonly maxSearchFiles: number;
  private readonly maxSearchMatches: number;
  private readonly trees = new Map<string, CachedTree>();
  private readonly resolved = new Map<string, ResolvedRepo>();

  constructor(options: McpWorkspaceOptions) {
    this.api = options.api;
    this.cache = options.cache;
    this.overlay = options.overlay;
    this.context = options.context;
    this.searchConcurrency = options.searchConcurrency ?? 4;
    this.maxSearchFiles = options.maxSearchFiles ?? 40;
    this.maxSearchMatches = options.maxSearchMatches ?? 50;
  }

  listTools(): McpToolDefinition[] {
    return MCP_TOOLS;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolResult> {
    try {
      switch (name) {
        case "read":
          return await this.read(args);
        case "write":
          return await this.write(args);
        case "glob":
          return await this.glob(args);
        case "rg":
          return await this.rg(args);
        default:
          return textResult(`Unknown tool "${name}".`, { error: "unknown_tool" }, true);
      }
    } catch (error) {
      return errorResult(error);
    }
  }

  exportPatch(resolved?: ResolvedRepo) {
    const context = resolved
      ? { ...this.context, host: resolved.host, owner: resolved.owner, repo: resolved.repo, ref: resolved.ref, sha: resolved.sha }
      : this.context;
    return this.overlay.exportPatch(context);
  }

  private async resolve(args: Record<string, unknown>): Promise<ResolvedRepo> {
    const key = `${asString(args.repo) ?? ""}|${asString(args.ref) ?? ""}`;
    const cached = this.resolved.get(key);
    if (cached) return cached;
    const resolved = await this.api.resolveRepo(this.context, asString(args.repo), asString(args.ref));
    this.resolved.set(key, resolved);
    return resolved;
  }

  private overlayContext(resolved: ResolvedRepo): RepoContext {
    return {
      host: resolved.host,
      owner: resolved.owner,
      repo: resolved.repo,
      ref: resolved.ref || resolved.sha,
      sha: resolved.sha,
    };
  }

  private async loadTree(resolved: ResolvedRepo): Promise<TreeEntry[]> {
    const memoKey = `${resolved.host}|${resolved.owner}/${resolved.repo}|${resolved.sha}`;
    const memo = this.trees.get(memoKey);
    if (memo) return memo.entries;

    const cacheKey = treeCacheKey(resolved.host, resolved.owner, resolved.repo, resolved.sha);
    const cached = await this.cache.get(cacheKey);
    if (cached) {
      const entries = JSON.parse(cached) as TreeEntry[];
      this.trees.set(memoKey, { resolved, entries });
      return entries;
    }

    const entries = await this.api.getTree(resolved.host, resolved.owner, resolved.repo, resolved.sha);
    await this.cache.set({
      key: cacheKey,
      kind: "tree",
      host: resolved.host,
      owner: resolved.owner,
      repo: resolved.repo,
      ref: resolved.sha,
      payload: JSON.stringify(entries),
    });
    if (resolved.ref !== resolved.sha) {
      await this.cache.set({
        key: treeCacheKey(resolved.host, resolved.owner, resolved.repo, resolved.ref),
        kind: "tree",
        host: resolved.host,
        owner: resolved.owner,
        repo: resolved.repo,
        ref: resolved.ref,
        payload: JSON.stringify(entries),
      });
    }
    this.trees.set(memoKey, { resolved, entries });
    return entries;
  }

  private async loadFile(resolved: ResolvedRepo, path: string): Promise<string> {
    const overlayHit = this.overlay.read(this.overlayContext(resolved), path);
    if (overlayHit) {
      if (overlayHit.deleted) throw new RepoApiError("not_found", `${path} was deleted in the virtual overlay.`);
      return overlayHit.content;
    }

    const shaKey = fileCacheKey(resolved.host, resolved.owner, resolved.repo, resolved.sha, path);
    const cached = await this.cache.get(shaKey);
    if (cached !== undefined) return cached;

    const file = await this.api.getFile(resolved.host, resolved.owner, resolved.repo, resolved.sha, path);
    await this.cache.set({
      key: shaKey,
      kind: "file",
      host: resolved.host,
      owner: resolved.owner,
      repo: resolved.repo,
      ref: resolved.sha,
      path,
      payload: file.content,
    });
    return file.content;
  }

  private sliceLines(content: string, offset?: number, limit?: number): { text: string; startLine: number; endLine: number } {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const start = Math.max(1, offset ?? 1);
    const end = limit ? Math.min(lines.length, start + limit - 1) : lines.length;
    const sliced = lines.slice(start - 1, end);
    const numbered = sliced.map((line, index) => `${start + index}| ${line}`).join("\n");
    return { text: numbered, startLine: start, endLine: start + sliced.length - 1 };
  }

  private async read(args: Record<string, unknown>): Promise<McpToolResult> {
    const path = normalizePath(asString(args.path) ?? "");
    if (!path) return textResult("read requires path.", { error: "invalid" }, true);
    const resolved = await this.resolve(args);
    const content = await this.loadFile(resolved, path);
    const sliced = this.sliceLines(content, asNumber(args.offset), asNumber(args.limit));
    return textResult(sliced.text, {
      path,
      repo: `${resolved.owner}/${resolved.repo}`,
      ref: resolved.sha,
      startLine: sliced.startLine,
      endLine: sliced.endLine,
      overlay: this.overlay.has(this.overlayContext(resolved), path),
    });
  }

  private async write(args: Record<string, unknown>): Promise<McpToolResult> {
    const path = normalizePath(asString(args.path) ?? "");
    if (!path) return textResult("write requires path.", { error: "invalid" }, true);
    const resolved = await this.resolve(args);
    const overlayCtx = this.overlayContext(resolved);
    let current: string | null = null;
    try {
      current = await this.loadFile(resolved, path);
    } catch (error) {
      if (!(error instanceof RepoApiError) || error.code !== "not_found") throw error;
      current = this.overlay.read(overlayCtx, path)?.content ?? null;
    }

    const written = this.overlay.write(
      overlayCtx,
      {
        path,
        content: typeof args.content === "string" ? args.content : undefined,
        oldString: typeof args.old_string === "string" ? args.old_string : undefined,
        newString: typeof args.new_string === "string" ? args.new_string : undefined,
        replaceAll: asBoolean(args.replace_all, false),
        deleteFile: asBoolean(args.delete, false),
      },
      current,
    );
    const exported = this.overlay.exportPatch(overlayCtx);
    return textResult(
      `Virtual edit saved for ${path}. GitHub was not modified.\n\n${exported?.patch ?? ""}`.trim(),
      {
        path: written.path,
        overlay: true,
        deleted: written.deleted,
        patch: exported?.patch ?? "",
      },
    );
  }

  private visiblePaths(resolved: ResolvedRepo, entries: TreeEntry[]): string[] {
    const overlayCtx = this.overlayContext(resolved);
    const paths = new Set(entries.filter((entry) => entry.type === "blob").map((entry) => entry.path));
    for (const file of this.overlay.list(overlayCtx)) {
      if (file.deleted) paths.delete(file.path);
      else paths.add(file.path);
    }
    return [...paths].sort();
  }

  private async glob(args: Record<string, unknown>): Promise<McpToolResult> {
    const pattern = asString(args.pattern);
    if (!pattern) return textResult("glob requires pattern.", { error: "invalid" }, true);
    const resolved = await this.resolve(args);
    const prefix = normalizePath(asString(args.path) ?? "");
    const entries = await this.loadTree(resolved);
    let paths = this.visiblePaths(resolved, entries);
    if (prefix) paths = paths.filter((path) => path === prefix || path.startsWith(`${prefix}/`));
    const matches = filterByGlob(paths, pattern);
    return textResult(matches.join("\n") || "(no matches)", {
      pattern,
      matches,
      count: matches.length,
      repo: `${resolved.owner}/${resolved.repo}`,
      ref: resolved.sha,
    });
  }

  private compileSearch(pattern: string, literal: boolean, caseSensitive: boolean): RegExp {
    const source = literal ? pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : pattern;
    return new RegExp(source, caseSensitive ? "g" : "gi");
  }

  private async rg(args: Record<string, unknown>): Promise<McpToolResult> {
    const pattern = asString(args.pattern);
    if (!pattern) return textResult("rg requires pattern.", { error: "invalid" }, true);
    const resolved = await this.resolve(args);
    const glob = asString(args.glob);
    const prefix = normalizePath(asString(args.path) ?? "");
    const caseSensitive = asBoolean(args.case_sensitive, true);
    const literal = asBoolean(args.literal, false);
    const contextLines = Math.max(0, asNumber(args.context) ?? 0);
    const maxMatches = Math.max(1, asNumber(args.max_matches) ?? this.maxSearchMatches);
    const maxFiles = Math.max(1, asNumber(args.max_files) ?? this.maxSearchFiles);
    const regex = this.compileSearch(pattern, literal, caseSensitive);

    const entries = await this.loadTree(resolved);
    let candidates = this.visiblePaths(resolved, entries);
    if (prefix) {
      candidates = candidates.filter((path) => path === prefix || path.startsWith(`${prefix}/`) || matchGlob(prefix, path));
    }
    if (glob) candidates = filterByGlob(candidates, glob);
    candidates = candidates.slice(0, maxFiles);

    const matches: Array<{ path: string; line: number; text: string; context?: string[] }> = [];
    await mapPool(candidates, this.searchConcurrency, async (path) => {
      if (matches.length >= maxMatches) return;
      let content: string;
      try {
        content = await this.loadFile(resolved, path);
      } catch {
        return;
      }
      const lines = content.replace(/\r\n/g, "\n").split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        if (matches.length >= maxMatches) break;
        const line = lines[i] ?? "";
        regex.lastIndex = 0;
        if (!regex.test(line)) continue;
        const start = Math.max(0, i - contextLines);
        const end = Math.min(lines.length, i + contextLines + 1);
        matches.push({
          path,
          line: i + 1,
          text: line,
          context: contextLines ? lines.slice(start, end) : undefined,
        });
      }
    });

    const rendered = matches
      .map((match) => {
        if (!match.context) return `${match.path}:${match.line}:${match.text}`;
        return match.context
          .map((line, index) => {
            const lineNo = match.line - Math.min(contextLines, match.line - 1) + index;
            const marker = lineNo === match.line ? ":" : "-";
            return `${match.path}${marker}${lineNo}${marker}${line}`;
          })
          .join("\n");
      })
      .join("\n");

    return textResult(rendered || "(no matches)", {
      pattern,
      matches,
      filesSearched: candidates.length,
      truncated: matches.length >= maxMatches,
    });
  }
}
