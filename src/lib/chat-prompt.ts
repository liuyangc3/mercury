import type { ChatMessageRecord, RepoContext, Settings } from "../shared/types";
import type { ChatMessage } from "./providers";
import { formatRepoContext } from "./chat-slash";

export function buildChatSystemPrompt(
  settings: Settings,
  context: RepoContext | null,
  toolsEnabled: boolean,
): string {
  const language =
    settings.language === "zh"
      ? "Reply in Simplified Chinese unless the user writes in another language."
      : settings.language === "en"
        ? "Reply in English."
        : "Reply in the user's language.";
  const custom = settings.customInstructions.trim();
  return [
    "You are Mercury, a careful coding assistant for GitHub and GitHub Enterprise repositories.",
    "You can answer questions about the bound codebase and propose local code edits.",
    toolsEnabled && context
      ? "Use the read, glob, rg, and write tools to inspect the repository. write never changes GitHub; it only stores a local virtual patch that later read/rg calls can see."
      : "Repository tools are unavailable for this turn. Answer from the conversation and say when you need a bound repository.",
    context ? `Bound repository: ${formatRepoContext(context)}.` : "No repository is currently bound.",
    "When you edit files, explain the change and keep patches focused.",
    language,
    custom ? `Additional instructions:\n${custom}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function historyToChatMessages(messages: ChatMessageRecord[]): ChatMessage[] {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .filter((message) => message.content.trim())
    .map((message) => ({
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.content,
    }));
}
