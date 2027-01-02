import type { CacheStats, ChatThread, RepoContext, VirtualPatchExport } from "../shared/types";

export interface SlashCommand {
  name: "/new" | "/clear" | "/context" | "/patch";
  description: string;
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: "/new", description: "Create a new thread" },
  { name: "/clear", description: "Clear messages and virtual patches in this thread" },
  { name: "/context", description: "Show the bound host, repo, ref/PR, and cache stats" },
  { name: "/patch", description: "Show or export accumulated virtual patches" },
];

export interface ParsedSlash {
  command: SlashCommand["name"];
  args: string;
}

export function parseSlashCommand(input: string): ParsedSlash | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  const [raw, ...rest] = trimmed.split(/\s+/);
  const name = (raw ?? "").toLowerCase();
  const match = SLASH_COMMANDS.find((item) => item.name === name);
  if (!match) return null;
  return { command: match.name, args: rest.join(" ") };
}

export function matchSlashCommands(input: string): SlashCommand[] {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/") || trimmed.includes(" ")) return [];
  const prefix = trimmed.toLowerCase();
  return SLASH_COMMANDS.filter((item) => item.name.startsWith(prefix));
}

export function formatRepoContext(context: RepoContext | null | undefined): string {
  if (!context?.host || !context.owner || !context.repo) return "No repository context is bound.";
  const ref = context.ref || context.sha || "HEAD";
  const pr = context.pullNumber ? ` · PR #${context.pullNumber}` : "";
  const path = context.path ? ` · ${context.path}` : "";
  return `${context.host} · ${context.owner}/${context.repo}@${ref}${pr}${path}`;
}

export function formatContextReport(context: RepoContext | null | undefined, stats: CacheStats): string {
  return [
    formatRepoContext(context),
    `Cache: ${stats.backend}, ${stats.entries} entries, ${stats.bytes} bytes, ${stats.hits} hits, ${stats.misses} misses.`,
  ].join("\n");
}

export function formatPatchReport(exported: VirtualPatchExport | null): string {
  if (!exported?.patch) return "No virtual patches in this thread.";
  const files = exported.files.map((file) => file.path).join(", ");
  return `Virtual patches for ${exported.owner}/${exported.repo}@${exported.ref}: ${files}\n\n${exported.patch}`;
}

export function titleFromPrompt(prompt: string): string {
  const line = prompt.trim().split("\n")[0]?.trim() || "New thread";
  return line.length > 48 ? `${line.slice(0, 45)}…` : line;
}

export function contextBadgeLabel(context: RepoContext | null | undefined): string {
  if (!context?.owner || !context.repo) return "No repo";
  const ref = context.pullNumber ? `PR #${context.pullNumber}` : context.ref || context.sha || "HEAD";
  return `${context.owner}/${context.repo}@${ref}`;
}

export function shouldAutoTitle(thread: ChatThread): boolean {
  return !thread.title || thread.title === "New thread";
}
