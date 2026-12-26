import { parseGithubLocation } from "./ghes";
import type { RepoContext } from "../shared/types";

const SHA_RE = /^[0-9a-f]{7,40}$/i;
const REPO_SPEC_RE =
  /^(?:(?<host>[a-z0-9.-]+(?::\d{1,5})?)\/)?(?<owner>[A-Za-z0-9_.-]+)\/(?<repo>[A-Za-z0-9_.-]+)(?:@(?<ref>[^\s]+))?$/i;

export function isCommitSha(value: string | undefined): boolean {
  return Boolean(value && SHA_RE.test(value));
}

export function normalizeHost(host: string): string {
  const value = host.trim().toLowerCase().replace(/^www\./, "");
  return value === "api.github.com" ? "github.com" : value;
}

export function repoSlug(owner: string, repo: string): string {
  return `${owner}/${repo}`;
}

export function parseRepoSpec(
  spec: string,
  fallbackHost = "github.com",
): { host: string; owner: string; repo: string; ref?: string } | null {
  const trimmed = spec.trim().replace(/^https?:\/\//, "");
  const match = trimmed.match(REPO_SPEC_RE);
  if (!match?.groups) return null;
  return {
    host: normalizeHost(match.groups.host || fallbackHost),
    owner: match.groups.owner,
    repo: match.groups.repo.replace(/\.git$/, ""),
    ref: match.groups.ref,
  };
}

export function overlayKey(context: Pick<RepoContext, "host" | "owner" | "repo" | "ref" | "sha">): string {
  const ref = context.ref || context.sha || "HEAD";
  return `${normalizeHost(context.host)}|${context.owner}/${context.repo}|${ref}`;
}

export function cacheRepoKey(host: string, owner: string, repo: string, shaOrRef: string): string {
  return `${normalizeHost(host)}|${owner}/${repo}|${shaOrRef}`;
}

function firstSha(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  const match = text.match(/\b[0-9a-f]{40}\b/i);
  return match?.[0];
}

export function extractShasFromDocument(doc: Document): { sha?: string; headSha?: string; baseSha?: string } {
  const permalink =
    doc.querySelector<HTMLAnchorElement>("a[href*='/blob/'], a[href*='/commit/'], a.permalink")?.getAttribute("href") ??
    "";
  const commitInput = doc.querySelector<HTMLInputElement>("input[name='commit'], input[name='sha']")?.value;
  const oid =
    doc.querySelector("[data-commit-oid], [data-head-sha], [data-current-commit]")?.getAttribute("data-commit-oid") ||
    doc.querySelector("[data-head-sha]")?.getAttribute("data-head-sha") ||
    doc.querySelector("[data-current-commit]")?.getAttribute("data-current-commit");
  const sha = firstSha(commitInput) || firstSha(oid) || firstSha(permalink);

  const headSha =
    firstSha(doc.querySelector("[data-head-sha], .head-sha, .commit-ref.head-ref")?.textContent) ||
    firstSha(doc.querySelector("[data-hydro-click-payload]")?.getAttribute("data-hydro-click-payload"));
  const baseSha = firstSha(doc.querySelector("[data-base-sha], .base-sha, .commit-ref.base-ref")?.textContent);

  return { sha, headSha: headSha || sha, baseSha };
}

export function resolveRepoContextFromUrl(url: string, doc?: Document): RepoContext | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const location = parseGithubLocation(url);
  if (!location.owner || !location.repo) return null;

  const fromDom = doc ? extractShasFromDocument(doc) : {};
  const sha = location.sha || fromDom.sha || fromDom.headSha;
  const ref = location.ref || (location.kind === "pr-files" ? fromDom.headSha : undefined) || sha;

  return {
    host: normalizeHost(parsed.host),
    owner: location.owner,
    repo: location.repo,
    ref,
    sha,
    pullNumber: location.pullNumber,
    headSha: fromDom.headSha || (location.kind === "pr-files" ? sha : undefined),
    baseSha: fromDom.baseSha,
    path: location.path,
    pageUrl: url,
  };
}

export function mergeRepoContext(base: RepoContext | null | undefined, extra: Partial<RepoContext> | undefined): RepoContext | null {
  if (!base && !extra?.owner) return base ?? null;
  const host = extra?.host || base?.host;
  const owner = extra?.owner || base?.owner;
  const repo = extra?.repo || base?.repo;
  if (!host || !owner || !repo) return base ?? null;
  return {
    host: normalizeHost(host),
    owner,
    repo,
    ref: extra?.ref ?? base?.ref,
    sha: extra?.sha ?? base?.sha,
    pullNumber: extra?.pullNumber ?? base?.pullNumber,
    headSha: extra?.headSha ?? base?.headSha,
    baseSha: extra?.baseSha ?? base?.baseSha,
    path: extra?.path ?? base?.path,
    pageUrl: extra?.pageUrl ?? base?.pageUrl,
  };
}
