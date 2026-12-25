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

export function isGithubHost(hostname: string, ghesHosts: string[] = []): boolean {
  const host = hostname.trim().toLowerCase();
  if (host === "github.com" || host === "www.github.com") return true;
  return ghesHosts.map((item) => item.toLowerCase()).includes(host);
}

export function parseGithubLocation(url: string): {
  host: string;
  owner?: string;
  repo?: string;
  kind: "pr-files" | "blob" | "commit" | "other";
  pullNumber?: string;
  path?: string;
} {
  const parsed = new URL(url);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const owner = parts[0];
  const repo = parts[1];
  const section = parts[2];

  if (owner && repo && section === "pull" && (parts[4] === "files" || parts[4] === "changes")) {
    return {
      host: parsed.host,
      owner,
      repo,
      kind: "pr-files",
      pullNumber: parts[3],
    };
  }

  if (owner && repo && (section === "blob" || section === "blame")) {
    return {
      host: parsed.host,
      owner,
      repo,
      kind: "blob",
      path: parts.slice(4).join("/"),
    };
  }

  if (owner && repo && section === "commit") {
    return {
      host: parsed.host,
      owner,
      repo,
      kind: "commit",
    };
  }

  return { host: parsed.host, owner, repo, kind: "other" };
}
