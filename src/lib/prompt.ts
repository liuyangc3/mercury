import type { ReviewRequest, Settings } from "../shared/types";
import type { ChatMessage } from "./providers";

function languageInstruction(settings: Settings): string {
  if (settings.language === "zh") return "Write every finding in Simplified Chinese.";
  if (settings.language === "en") return "Write every finding in English.";
  return "Write findings in the language of nearby comments when that is obvious; otherwise use English.";
}

export function buildReviewMessages(request: ReviewRequest, settings: Settings, truncated: boolean): ChatMessage[] {
  const custom = settings.customInstructions.trim();
  const system = [
    "You are Mercury, a careful senior code reviewer.",
    "Return ONLY a JSON object with this shape:",
    '{"findings":[{"line":12,"endLine":12,"side":"RIGHT","severity":"bug|security|performance|nit|readability","category":"bug","title":"short title","explanation":"what is wrong and why","suggestion":"concrete improvement","suggestedCode":"optional replacement snippet"}]}',
    "Rules:",
    "- Comment only on real issues. An empty findings array is correct when the code is fine.",
    "- line is the 1-based line number in the new file (RIGHT) unless the issue exists only on a deleted line, then use LEFT.",
    "- Keep at most 8 findings, most severe first.",
    "- Prefer bugs, security, and performance over style nits.",
    "- suggestedCode, when present, must be a drop-in replacement for the cited lines.",
    languageInstruction(settings),
    custom ? `Additional reviewer instructions:\n${custom}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const range =
    request.startLine && request.endLine ? `Selected lines: ${request.startLine}-${request.endLine}\n` : "";
  const user = [
    `Path: ${request.path}`,
    request.language ? `Language: ${request.language}` : "",
    `Mode: ${request.mode}`,
    range,
    truncated ? "Note: the file or diff was truncated to the configured size limit." : "",
    "",
    request.content,
  ]
    .filter((line) => line !== "")
    .join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export function buildTestMessages(): ChatMessage[] {
  return [
    { role: "system", content: 'Reply with a JSON object: {"ok":true}' },
    { role: "user", content: "Connection test. Return only JSON." },
  ];
}

export function truncateContent(content: string, maxChars: number): { content: string; truncated: boolean } {
  if (content.length <= maxChars) return { content, truncated: false };
  return {
    content: `${content.slice(0, maxChars)}\n\n[truncated at ${maxChars} characters]`,
    truncated: true,
  };
}
