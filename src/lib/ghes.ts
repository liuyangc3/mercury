const HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const LOCALHOST_RE = /^localhost(?::\d{1,5})?$/i;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?$/;
const HOST_PORT_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?$/i;

export class GhesHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GhesHostError";
  }
}

export function normalizeGhesHost(input: string): string {
  let value = input.trim().toLowerCase();
  if (!value) {
    throw new GhesHostError("Enter a GitHub Enterprise Server hostname.");
  }

  value = value.replace(/^https?:\/\//, "");
  value = value.split("/")[0] ?? "";
  value = value.replace(/\.$/, "");

  if (!value) {
    throw new GhesHostError("Enter a GitHub Enterprise Server hostname.");
  }

  if (value === "github.com" || value === "www.github.com") {
    throw new GhesHostError("github.com is already enabled.");
  }

  const hostOnly = value.replace(/:\d{1,5}$/, "");
  const valid =
    HOSTNAME_RE.test(hostOnly) ||
    HOST_PORT_RE.test(value) ||
    LOCALHOST_RE.test(value) ||
    IPV4_RE.test(value);

  if (!valid) {
    throw new GhesHostError(`"${input.trim()}" is not a valid hostname.`);
  }

  if (IPV4_RE.test(value)) {
    const octets = hostOnly.split(".").map(Number);
    if (octets.some((part) => part > 255)) {
      throw new GhesHostError(`"${input.trim()}" is not a valid hostname.`);
    }
  }

  return value;
}

export function ghesOriginPatterns(host: string): string[] {
  const normalized = normalizeGhesHost(host);
  return [`https://${normalized}/*`, `http://${normalized}/*`];
}

export function ghesScriptId(host: string): string {
  return `nit-ai-ghes-${normalizeGhesHost(host).replace(/[^a-z0-9]+/g, "-")}`;
}

function hostWithoutPort(host: string): string {
  return host.replace(/:\d{1,5}$/, "");
}

export function isGithubHost(hostname: string, ghesHosts: string[] = []): boolean {
  const host = hostname.trim().toLowerCase();
  const bare = hostWithoutPort(host);
  if (bare === "github.com" || bare === "www.github.com") return true;
  return ghesHosts.some((item) => {
    const stored = item.trim().toLowerCase();
    if (!stored) return false;
    if (stored.includes(":")) return stored === host;
    return stored === host || stored === bare;
  });
}

export function parseGithubLocation(url: string): {
  host: string;
  owner?: string;
  repo?: string;
  kind: "pr-files" | "blob" | "tree" | "commit" | "other";
  pullNumber?: string;
  path?: string;
  ref?: string;
  sha?: string;
} {
  const parsed = new URL(url);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const owner = parts[0];
  const repo = parts[1];
  const section = parts[2];
  const shaParam = parsed.searchParams.get("sha") || parsed.searchParams.get("commit") || undefined;

  if (owner && repo && section === "pull" && (parts[4] === "files" || parts[4] === "changes" || !parts[4])) {
    return {
      host: parsed.host,
      owner,
      repo,
      kind: parts[4] === "files" || parts[4] === "changes" ? "pr-files" : "other",
      pullNumber: parts[3],
      sha: shaParam,
    };
  }

  if (owner && repo && (section === "blob" || section === "blame" || section === "tree" || section === "raw")) {
    const rest = parts.slice(3);
    const ref = rest[0];
    const path = rest.slice(1).join("/");
    const sha = ref && /^[0-9a-f]{7,40}$/i.test(ref) ? ref : shaParam;
    return {
      host: parsed.host,
      owner,
      repo,
      kind: section === "tree" ? "tree" : "blob",
      ref,
      sha,
      path: path || undefined,
    };
  }

  if (owner && repo && section === "commit") {
    return {
      host: parsed.host,
      owner,
      repo,
      kind: "commit",
      sha: parts[3] || shaParam,
      ref: parts[3],
    };
  }

  return { host: parsed.host, owner, repo, kind: "other", sha: shaParam };
}
