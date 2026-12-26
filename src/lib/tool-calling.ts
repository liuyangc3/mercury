import { MAX_TOOL_CALLS, MAX_TOOL_RESULT_CHARS, MAX_TOOL_STEPS } from "../shared/defaults";
import type { ApiStyle, Settings } from "../shared/types";
import type { McpToolDefinition, McpToolResult, McpWorkspace } from "./mcp-tools";
import { resolveApiStyle } from "./providers";

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ProviderTurn {
  text: string;
  toolCalls: ToolCall[];
  rawAssistant: unknown;
}

export interface ToolLoopBudget {
  maxSteps?: number;
  maxToolCalls?: number;
  maxResultChars?: number;
}

export function openaiTools(tools: McpToolDefinition[]): unknown[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }));
}

export function anthropicTools(tools: McpToolDefinition[]): unknown[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
  }));
}

function parseArgs(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      return { raw: value };
    }
  }
  return {};
}

export function extractOpenAITurn(payload: unknown): ProviderTurn {
  if (!payload || typeof payload !== "object") {
    throw new Error("OpenAI-compatible response was not an object.");
  }
  const record = payload as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error("OpenAI-compatible response did not include choices.");
  }
  const first = choices[0] as Record<string, unknown>;
  const message = (first.message ?? {}) as Record<string, unknown>;
  const toolCalls: ToolCall[] = [];
  if (Array.isArray(message.tool_calls)) {
    for (const item of message.tool_calls) {
      if (!item || typeof item !== "object") continue;
      const call = item as Record<string, unknown>;
      const fn = (call.function ?? {}) as Record<string, unknown>;
      const name = typeof fn.name === "string" ? fn.name : "";
      if (!name) continue;
      toolCalls.push({
        id: typeof call.id === "string" ? call.id : `call_${toolCalls.length + 1}`,
        name,
        arguments: parseArgs(fn.arguments),
      });
    }
  }

  let text = "";
  if (typeof message.content === "string") text = message.content;
  else if (typeof first.text === "string") text = first.text;
  else if (Array.isArray(message.content)) {
    text = message.content
      .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : ""))
      .join("");
  }

  return { text, toolCalls, rawAssistant: message };
}

export function extractAnthropicTurn(payload: unknown): ProviderTurn {
  if (!payload || typeof payload !== "object") {
    throw new Error("Anthropic response was not an object.");
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.content)) {
    throw new Error("Anthropic response did not include content.");
  }
  const toolCalls: ToolCall[] = [];
  const texts: string[] = [];
  for (const part of record.content) {
    if (!part || typeof part !== "object") continue;
    const item = part as Record<string, unknown>;
    if (item.type === "text") texts.push(String(item.text ?? ""));
    if (item.type === "tool_use" && typeof item.name === "string") {
      toolCalls.push({
        id: typeof item.id === "string" ? item.id : `tool_${toolCalls.length + 1}`,
        name: item.name,
        arguments: parseArgs(item.input),
      });
    }
  }
  return { text: texts.join(""), toolCalls, rawAssistant: record.content };
}

export function extractProviderTurn(settings: Settings, payload: unknown): ProviderTurn {
  return resolveApiStyle(settings) === "anthropic" ? extractAnthropicTurn(payload) : extractOpenAITurn(payload);
}

export function looksLikeUnsupportedTools(status: number, body: string): boolean {
  if (status !== 400 && status !== 404 && status !== 422) return false;
  return /tool|function.?call|tool_choice|unknown field|unexpected/i.test(body);
}

export function appendOpenAIToolRound(
  messages: unknown[],
  assistant: unknown,
  results: Array<{ id: string; result: McpToolResult }>,
): unknown[] {
  return [
    ...messages,
    { role: "assistant", content: (assistant as { content?: unknown })?.content ?? null, tool_calls: (assistant as { tool_calls?: unknown }).tool_calls },
    ...results.map((item) => ({
      role: "tool",
      tool_call_id: item.id,
      content: item.result.content.map((part) => part.text).join("\n"),
    })),
  ];
}

export function appendAnthropicToolRound(
  messages: unknown[],
  assistantContent: unknown,
  results: Array<{ id: string; result: McpToolResult }>,
): unknown[] {
  return [
    ...messages,
    { role: "assistant", content: assistantContent },
    {
      role: "user",
      content: results.map((item) => ({
        type: "tool_result",
        tool_use_id: item.id,
        is_error: Boolean(item.result.isError),
        content: item.result.content.map((part) => part.text).join("\n").slice(0, MAX_TOOL_RESULT_CHARS),
      })),
    },
  ];
}

export async function executeToolCalls(
  workspace: McpWorkspace,
  calls: ToolCall[],
  remainingBudget: number,
): Promise<Array<{ id: string; result: McpToolResult }>> {
  const selected = calls.slice(0, Math.max(0, remainingBudget));
  const results: Array<{ id: string; result: McpToolResult }> = [];
  for (const call of selected) {
    results.push({ id: call.id, result: await workspace.callTool(call.name, call.arguments) });
  }
  for (const call of calls.slice(selected.length)) {
    results.push({
      id: call.id,
      result: {
        content: [{ type: "text", text: "Tool call budget exhausted." }],
        isError: true,
      },
    });
  }
  return results;
}

export function defaultBudget(): Required<ToolLoopBudget> {
  return {
    maxSteps: MAX_TOOL_STEPS,
    maxToolCalls: MAX_TOOL_CALLS,
    maxResultChars: MAX_TOOL_RESULT_CHARS,
  };
}

export function apiStyleOf(settings: Settings): ApiStyle {
  return resolveApiStyle(settings);
}
