import { MAX_REPO_FILE_BYTES } from "../shared/defaults";
import type { RepoContext, Settings, SessionFetchResult } from "../shared/types";
import { patForHost } from "../shared/storage";
import { isCommitSha, normalizeHost, parseRepoSpec } from "./repo-context";
import { refCacheKey, type RepoCache } from "./repo-cache";

export type RepoApiErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limit"
  | "binary"
  | "too_large"
  | "network"
  | "invalid"
  | "http";

export class RepoApiError extends Error {
  code: RepoApiErrorCode;
  status?: number;

  constructor(code: RepoApiErrorCode, message: string, status?: number) {
    super(message);
    this.name = "RepoApiError";
    this.code = code;
    this.status = status;
  }
}

export interface TreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  size?: number;
  sha?: string;
}

export interface FileContent {
  path: string;
  content: string;
  sha?: string;
  size: number;
  encoding: "utf-8";
}

export interface ResolvedRepo {
  host: string;
  owner: string;
  repo: string;
  ref: string;
  sha: string;
  defaultBranch?: string;
  headSha?: string;
  baseSha?: string;
}

export interface RepoApiDeps {
  fetchImpl?: typeof fetch;
  sessionFetch?: (url: string, accept?: string) => Promise<SessionFetchResult>;
  settings: Settings;
  cache?: RepoCache;
}

interface HttpResult {
  status: number;
  body: string;
  headers: Headers;
  contentType: string;
}

const TEXT_DECODER = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : null;

export function githubApiBase(host: string): string {
  const normalized = normalizeHost(host);
  if (normalized === "github.com") return "https://api.github.com";
  return `https://${normalized}/api/v3`;
}

export function githubWebOrigin(host: string): string {
  return `https://${normalizeHost(host)}`;
}

export function classifyRepoHttpError(status: number, body: string, remaining?: string | null): RepoApiError {
  const snippet = body.replace(/\s+/g, " ").trim().slice(0, 240);
  if (status === 401) {
    return new RepoApiError("unauthorized", "GitHub authentication failed. Sign in or add a personal access token.", status);
  }
  if (status === 403) {
    if (remaining === "0" || /rate limit/i.test(body)) {
      return new RepoApiError("rate_limit", "GitHub API rate limit exceeded. Add a PAT or wait and try again.", status);
    }
    return new RepoApiError("forbidden", snippet || "GitHub denied access to this repository.", status);
  }
  if (status === 404) {
    return new RepoApiError("not_found", "Repository, ref, or file was not found.", status);
  }
  if (status === 429) {
    return new RepoApiError("rate_limit", "GitHub API rate limit exceeded. Add a PAT or wait and try again.", status);
  }
  return new RepoApiError("http", snippet ? `GitHub returned HTTP ${status}: ${snippet}` : `GitHub returned HTTP ${status}.`, status);
}

export function looksBinary(bytes: Uint8Array, contentType = ""): boolean {
  if (/^(image|audio|video|font)\//i.test(contentType) || /octet-stream/i.test(contentType)) return true;
  const sample = bytes.subarray(0, Math.min(bytes.length, 8000));
  if (sample.includes(0)) return true;
  let suspicious = 0;
  for (const byte of sample) {
    if (byte < 7 || (byte > 13 && byte < 32)) suspicious += 1;
  }
  return sample.length > 0 && suspicious / sample.length > 0.3;
}

function decodeBase64(value: string): Uint8Array {
  const cleaned = value.replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToText(bytes: Uint8Array): string {
  if (TEXT_DECODER) return TEXT_DECODER.decode(bytes);
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}

function encodePath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export class RepoApi {
  private readonly fetchImpl: typeof fetch;
  private readonly sessionFetch?: RepoApiDeps["sessionFetch"];
  private readonly settings: Settings;
  private readonly cache?: RepoCache;

  constructor(deps: RepoApiDeps) {
    this.fetchImpl = deps.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.sessionFetch = deps.sessionFetch;
    this.settings = deps.settings;
    this.cache = deps.cache;
  }

  patFor(host: string): string {
    return patForHost(this.settings, host);
  }

  resolveTarget(spec: string | undefined, context: RepoContext): { host: string; owner: string; repo: string; ref?: string } {
    if (spec?.trim()) {
      const parsed = parseRepoSpec(spec, context.host);
      if (!parsed) throw new RepoApiError("invalid", `Invalid repository spec "${spec}". Use owner/repo@ref.`);
      return parsed;
    }
    return { host: context.host, owner: context.owner, repo: context.repo, ref: context.sha || context.ref };
  }

  async resolveRepo(context: RepoContext, spec?: string, refOverride?: string): Promise<ResolvedRepo> {
    const target = this.resolveTarget(spec, context);
    const host = normalizeHost(target.host);
    let ref = refOverride || target.ref || context.sha || context.ref || context.headSha || "";
    let headSha = context.headSha;
    let baseSha = context.baseSha;
    let defaultBranch: string | undefined;

    if (context.pullNumber && (!headSha || !baseSha) && target.owner === context.owner && target.repo === context.repo) {
      const pull = await this.getPull(host, target.owner, target.repo, context.pullNumber);
      headSha = pull.headSha;
      baseSha = pull.baseSha;
      if (!ref) ref = headSha;
    }

    if (!ref) {
      const repo = await this.getRepo(host, target.owner, target.repo);
      defaultBranch = repo.defaultBranch;
      ref = repo.defaultBranch;
    }

    const sha = isCommitSha(ref) && ref.length === 40 ? ref : await this.resolveSha(host, target.owner, target.repo, ref);
    return {
      host,
      owner: target.owner,
      repo: target.repo,
      ref,
      sha,
      defaultBranch,
      headSha,
      baseSha,
    };
  }

  async getTree(host: string, owner: string, repo: string, ref: string): Promise<TreeEntry[]> {
    const pat = this.patFor(host);
    if (pat) {
      return this.getTreeViaRest(host, owner, repo, ref, pat);
    }

    try {
      return await this.getTreeViaRest(host, owner, repo, ref);
    } catch (error) {
      if (!(error instanceof RepoApiError) || !["unauthorized", "forbidden", "not_found"].includes(error.code)) {
        throw error;
      }
    }

    return this.getTreeViaSession(host, owner, repo, ref);
  }

  async getFile(host: string, owner: string, repo: string, ref: string, path: string): Promise<FileContent> {
    const pat = this.patFor(host);
    if (pat) {
      return this.getFileViaRest(host, owner, repo, ref, path, pat);
    }

    try {
      return await this.getFileViaRest(host, owner, repo, ref, path);
    } catch (error) {
      if (!(error instanceof RepoApiError) || !["unauthorized", "forbidden", "not_found"].includes(error.code)) {
        throw error;
      }
    }

    return this.getFileViaSession(host, owner, repo, ref, path);
  }

  private async getRepo(host: string, owner: string, repo: string): Promise<{ defaultBranch: string }> {
    const result = await this.requestJson<{ default_branch?: string }>(
      `${githubApiBase(host)}/repos/${owner}/${repo}`,
      host,
    );
    return { defaultBranch: result.default_branch || "main" };
  }

  private async getPull(
    host: string,
    owner: string,
    repo: string,
    pullNumber: string,
  ): Promise<{ headSha: string; baseSha: string }> {
    try {
      const result = await this.requestJson<{ head?: { sha?: string }; base?: { sha?: string } }>(
        `${githubApiBase(host)}/repos/${owner}/${repo}/pulls/${pullNumber}`,
        host,
      );
      return { headSha: result.head?.sha || "", baseSha: result.base?.sha || "" };
    } catch (error) {
      if (this.patFor(host)) throw error;
      const html = await this.sessionGet(`${githubWebOrigin(host)}/${owner}/${repo}/pull/${pullNumber}`, "text/html");
      const shas = [...html.body.matchAll(/\b[0-9a-f]{40}\b/gi)].map((match) => match[0]!);
      return { headSha: shas[0] || "", baseSha: shas[1] || "" };
    }
  }

  private async resolveSha(host: string, owner: string, repo: string, ref: string): Promise<string> {
    const cacheKey = refCacheKey(host, owner, repo, ref);
    const cached = await this.cache?.get(cacheKey);
    if (cached && isCommitSha(cached) && cached.length === 40) return cached;

    let sha: string | undefined;
    try {
      const result = await this.requestJson<{ sha?: string }>(
        `${githubApiBase(host)}/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`,
        host,
      );
      if (result.sha) sha = result.sha;
    } catch (error) {
      if (this.patFor(host)) throw error;
    }

    if (!sha) {
      const html = await this.sessionGet(
        `${githubWebOrigin(host)}/${owner}/${repo}/commits/${encodeURIComponent(ref)}`,
        "text/html",
      );
      const match = html.body.match(new RegExp(`/${owner}/${repo}/commit/([0-9a-f]{40})`, "i"));
      if (match?.[1]) sha = match[1];
      else if (isCommitSha(ref)) sha = ref;
    }

    if (!sha) {
      throw new RepoApiError("not_found", `Could not resolve ref "${ref}" to a commit SHA.`);
    }

    await this.cache?.set({
      key: cacheKey,
      kind: "ref",
      host,
      owner,
      repo,
      ref,
      payload: sha,
    });
    return sha;
  }

  private async getTreeViaRest(host: string, owner: string, repo: string, ref: string, pat?: string): Promise<TreeEntry[]> {
    const payload = await this.requestJson<{
      tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
      truncated?: boolean;
    }>(`${githubApiBase(host)}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, host, pat);

    const entries: TreeEntry[] = [];
    for (const item of payload.tree ?? []) {
      if (!item.path || (item.type !== "blob" && item.type !== "tree" && item.type !== "commit")) continue;
      entries.push({ path: item.path, type: item.type, size: item.size, sha: item.sha });
    }
    return entries;
  }

  private async getTreeViaSession(host: string, owner: string, repo: string, ref: string): Promise<TreeEntry[]> {
    const sha = isCommitSha(ref) ? ref : await this.resolveSha(host, owner, repo, ref);
    const result = await this.sessionGet(`${githubWebOrigin(host)}/${owner}/${repo}/tree-list/${sha}`, "application/json");
    if (result.status >= 400) throw classifyRepoHttpError(result.status, result.body);
    try {
      const payload = JSON.parse(result.body) as { paths?: string[]; tree?: Array<{ path?: string }> };
      const paths = payload.paths ?? payload.tree?.map((item) => item.path).filter((path): path is string => Boolean(path)) ?? [];
      return paths.map((path) => ({ path, type: "blob" as const }));
    } catch {
      throw new RepoApiError("http", "GitHub session tree listing returned malformed JSON.");
    }
  }

  private async getFileViaRest(
    host: string,
    owner: string,
    repo: string,
    ref: string,
    path: string,
    pat?: string,
  ): Promise<FileContent> {
    const payload = await this.requestJson<{
      type?: string;
      encoding?: string;
      content?: string;
      size?: number;
      sha?: string;
      download_url?: string;
    }>(
      `${githubApiBase(host)}/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
      host,
      pat,
    );

    if (payload.type && payload.type !== "file") {
      throw new RepoApiError("invalid", `${path} is not a file.`);
    }
    const size = payload.size ?? 0;
    if (size > MAX_REPO_FILE_BYTES) {
      throw new RepoApiError("too_large", `${path} is ${size} bytes, which exceeds the ${MAX_REPO_FILE_BYTES} byte limit.`);
    }
    if (!payload.content) {
      if (payload.download_url) {
        return this.decodeFileBytes(path, await this.requestBytes(payload.download_url, host, pat), payload.sha, size);
      }
      throw new RepoApiError("too_large", `${path} is too large to read through the GitHub contents API.`);
    }
    const bytes = payload.encoding === "base64" ? decodeBase64(payload.content) : new TextEncoder().encode(payload.content);
    return this.decodeFileBytes(path, bytes, payload.sha, size || bytes.length);
  }

  private async getFileViaSession(host: string, owner: string, repo: string, ref: string, path: string): Promise<FileContent> {
    const url = `${githubWebOrigin(host)}/${owner}/${repo}/raw/${encodeURIComponent(ref)}/${encodePath(path)}`;
    const result = await this.sessionGet(url, "text/plain");
    if (result.status >= 400) throw classifyRepoHttpError(result.status, result.body);
    const bytes = new TextEncoder().encode(result.body);
    return this.decodeFileBytes(path, bytes, undefined, bytes.length, result.contentType);
  }

  private decodeFileBytes(
    path: string,
    bytes: Uint8Array,
    sha: string | undefined,
    size: number,
    contentType = "",
  ): FileContent {
    if (size > MAX_REPO_FILE_BYTES || bytes.length > MAX_REPO_FILE_BYTES) {
      throw new RepoApiError("too_large", `${path} exceeds the ${MAX_REPO_FILE_BYTES} byte read limit.`);
    }
    if (looksBinary(bytes, contentType)) {
      throw new RepoApiError("binary", `${path} looks like a binary file and cannot be reviewed as text.`);
    }
    return { path, content: bytesToText(bytes), sha, size: size || bytes.length, encoding: "utf-8" };
  }

  private async requestJson<T>(url: string, host: string, pat?: string): Promise<T> {
    const result = await this.request(url, host, pat, "application/vnd.github+json");
    if (result.status >= 400) {
      throw classifyRepoHttpError(result.status, result.body, result.headers.get("x-ratelimit-remaining"));
    }
    try {
      return JSON.parse(result.body) as T;
    } catch {
      throw new RepoApiError("http", "GitHub returned malformed JSON.");
    }
  }

  private async requestBytes(url: string, host: string, pat?: string): Promise<Uint8Array> {
    const token = pat ?? this.patFor(host);
    const headers: Record<string, string> = { Accept: "*/*" };
    if (token) headers.Authorization = `Bearer ${token}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "GET", headers, credentials: token ? "omit" : "include" });
    } catch (error) {
      throw new RepoApiError("network", error instanceof Error ? error.message : "Network request failed.");
    }
    if (!response.ok) {
      throw classifyRepoHttpError(response.status, await response.text(), response.headers.get("x-ratelimit-remaining"));
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  private async request(url: string, host: string, pat: string | undefined, accept: string): Promise<HttpResult> {
    const token = pat ?? this.patFor(host);
    const headers: Record<string, string> = {
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers,
        credentials: token ? "omit" : "include",
      });
    } catch (error) {
      throw new RepoApiError("network", error instanceof Error ? error.message : "Network request failed.");
    }

    return {
      status: response.status,
      body: await response.text(),
      headers: response.headers,
      contentType: response.headers.get("content-type") ?? "",
    };
  }

  private async sessionGet(url: string, accept: string): Promise<HttpResult> {
    if (this.sessionFetch) {
      const result = await this.sessionFetch(url, accept);
      if (!result.ok && result.status === 0) {
        throw new RepoApiError("network", result.error || "GitHub session request failed.");
      }
      return {
        status: result.status,
        body: result.body,
        headers: new Headers({ "content-type": result.contentType ?? "" }),
        contentType: result.contentType ?? "",
      };
    }

    try {
      const response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: accept },
        credentials: "include",
      });
      return {
        status: response.status,
        body: await response.text(),
        headers: response.headers,
        contentType: response.headers.get("content-type") ?? "",
      };
    } catch (error) {
      throw new RepoApiError("network", error instanceof Error ? error.message : "GitHub session request failed.");
    }
  }
}
