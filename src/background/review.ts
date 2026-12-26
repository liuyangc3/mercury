import { parseReviewJson } from "../lib/parse-review";
import { buildReviewMessages, buildTestMessages, truncateContent } from "../lib/prompt";
import {
  buildProviderRequest,
  classifyProviderError,
  extractProviderText,
  originPatternFromBaseUrl,
  parseJsonBody,
  resolveApiStyle,
  type ChatMessage,
  type ProviderRequestOptions,
} from "../lib/providers";
import { McpWorkspace } from "../lib/mcp-tools";
import { sessionOverlay } from "../lib/overlay";
import { RepoApi } from "../lib/repo-api";
import { repoCache } from "../lib/repo-cache";
import {
  anthropicTools,
  appendAnthropicToolRound,
  appendOpenAIToolRound,
  defaultBudget,
  executeToolCalls,
  extractProviderTurn,
  looksLikeUnsupportedTools,
  openaiTools,
} from "../lib/tool-calling";
import type {
  ProviderErrorInfo,
  RepoContext,
  ReviewRequest,
  ReviewResult,
  SessionFetchResult,
  Settings,
} from "../shared/types";

export class ReviewError extends Error {
  info: ProviderErrorInfo;

  constructor(info: ProviderErrorInfo) {
    super(info.message);
    this.name = "ReviewError";
    this.info = info;
  }
}

export interface ReviewRuntime {
  tabId?: number;
  sessionFetch?: (url: string, accept?: string) => Promise<SessionFetchResult>;
}

async function ensureHostPermission(baseUrl: string): Promise<void> {
  try {
    const origin = originPatternFromBaseUrl(baseUrl);
    const granted = await chrome.permissions.contains({ origins: [origin] });
    if (!granted) {
      throw new ReviewError({
        code: "permission",
        message: `Grant access to ${origin} from the Mercury AI popup or options page, then try again.`,
      });
    }
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    throw new ReviewError({
      code: "permission",
      message: "The provider Base URL is invalid.",
    });
  }
}

async function postProvider(
  settings: Settings,
  messages: ChatMessage[],
  options: ProviderRequestOptions,
): Promise<{ status: number; text: string; payload?: unknown }> {
  if (!settings.apiKey.trim()) {
    throw new ReviewError({ code: "missing_key", message: "Add an API key in the Mercury AI popup or options page." });
  }

  await ensureHostPermission(settings.baseUrl);
  const request = buildProviderRequest(settings, messages, options);

  let response: Response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
    });
  } catch (error) {
    throw new ReviewError(classifyProviderError(undefined, "", error instanceof Error ? error.message : "request failed"));
  }

  const text = await response.text();
  if (!response.ok) return { status: response.status, text };
  try {
    return { status: response.status, text, payload: parseJsonBody(text) };
  } catch (error) {
    throw new ReviewError({
      code: "malformed",
      message: error instanceof Error ? error.message : "The provider returned a malformed response.",
    });
  }
}

async function callProvider(settings: Settings, messages: ChatMessage[], jsonMode = true): Promise<string> {
  const result = await postProvider(settings, messages, { jsonMode });
  if (result.status >= 400) {
    if (jsonMode && result.status === 400 && /response_format|json_object/i.test(result.text)) {
      return callProvider(settings, messages, false);
    }
    throw new ReviewError(classifyProviderError(result.status, result.text));
  }
  try {
    return extractProviderText(settings, result.payload);
  } catch (error) {
    throw new ReviewError({
      code: "malformed",
      message: error instanceof Error ? error.message : "The provider returned a malformed response.",
    });
  }
}

async function runSingleShot(settings: Settings, request: ReviewRequest): Promise<ReviewResult> {
  const limited = truncateContent(request.content, settings.maxChars);
  const messages = buildReviewMessages({ ...request, content: limited.content }, settings, limited.truncated);
  const raw = await callProvider(settings, messages, true);
  const parsed = parseReviewJson(raw, request.path);
  return {
    findings: parsed.findings,
    truncated: limited.truncated,
    raw,
    usedTools: false,
    toolCalls: 0,
    patch: request.repoContext ? sessionOverlay.exportPatch(request.repoContext) : null,
  };
}

function toolsFor(settings: Settings, workspace: McpWorkspace): unknown[] {
  return resolveApiStyle(settings) === "anthropic" ? anthropicTools(workspace.listTools()) : openaiTools(workspace.listTools());
}

async function runToolReview(
  settings: Settings,
  request: ReviewRequest,
  workspace: McpWorkspace,
): Promise<ReviewResult> {
  const limited = truncateContent(request.content, settings.maxChars);
  const seed = buildReviewMessages({ ...request, content: limited.content }, settings, limited.truncated, {
    toolsEnabled: true,
  });
  const budget = defaultBudget();
  const tools = toolsFor(settings, workspace);
  let messages: unknown[] = seed;
  let toolCalls = 0;
  let raw = "";

  for (let step = 0; step < budget.maxSteps; step += 1) {
    const result = await postProvider(settings, seed, { jsonMode: false, tools, rawMessages: messages });
    if (result.status >= 400) {
      if (step === 0 && (result.status === 400 || looksLikeUnsupportedTools(result.status, result.text))) {
        return runSingleShot(settings, request);
      }
      throw new ReviewError(classifyProviderError(result.status, result.text));
    }

    const turn = extractProviderTurn(settings, result.payload);
    raw = turn.text;
    if (turn.toolCalls.length === 0) {
      const parsed = parseReviewJson(turn.text || "{}", request.path);
      return {
        findings: parsed.findings,
        truncated: limited.truncated,
        raw: turn.text,
        usedTools: toolCalls > 0,
        toolCalls,
        patch: workspace.exportPatch(),
      };
    }

    const executed = await executeToolCalls(workspace, turn.toolCalls, budget.maxToolCalls - toolCalls);
    toolCalls += turn.toolCalls.length;
    messages =
      resolveApiStyle(settings) === "anthropic"
        ? appendAnthropicToolRound(messages, turn.rawAssistant, executed)
        : appendOpenAIToolRound(messages, turn.rawAssistant, executed);

    if (toolCalls >= budget.maxToolCalls) break;
  }

  if (raw.trim()) {
    const parsed = parseReviewJson(raw, request.path);
    return {
      findings: parsed.findings,
      truncated: limited.truncated,
      raw,
      usedTools: true,
      toolCalls,
      patch: workspace.exportPatch(),
    };
  }

  return runSingleShot(settings, request);
}

export async function runReview(
  settings: Settings,
  request: ReviewRequest,
  runtime: ReviewRuntime = {},
): Promise<ReviewResult> {
  const context = request.repoContext;
  const toolsEnabled = Boolean(settings.mcpContextEnabled && context?.owner && context.repo && context.host);
  if (!toolsEnabled || !context) {
    return runSingleShot(settings, request);
  }

  const api = new RepoApi({
    settings,
    sessionFetch: runtime.sessionFetch,
    cache: repoCache,
  });
  const workspace = new McpWorkspace({
    api,
    cache: repoCache,
    overlay: sessionOverlay,
    context,
  });

  try {
    return await runToolReview(settings, request, workspace);
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    return runSingleShot(settings, request);
  }
}

export async function testConnection(settings: Settings): Promise<{ ok: true; preview: string }> {
  const raw = await callProvider(settings, buildTestMessages(), true);
  return { ok: true, preview: raw.slice(0, 200) };
}

export function workspaceFor(settings: Settings, context: RepoContext, runtime: ReviewRuntime = {}): McpWorkspace {
  return new McpWorkspace({
    api: new RepoApi({ settings, sessionFetch: runtime.sessionFetch, cache: repoCache }),
    cache: repoCache,
    overlay: sessionOverlay,
    context,
  });
}
