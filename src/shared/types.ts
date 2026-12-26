export type ProviderId = "litellm" | "openai" | "anthropic" | "custom";
export type ApiStyle = "openai" | "anthropic";
export type ReviewLanguage = "auto" | "zh" | "en";
export type Severity = "bug" | "security" | "performance" | "nit" | "readability";
export type DiffSide = "LEFT" | "RIGHT";
export type ReviewMode = "diff" | "file" | "selection";

export interface Settings {
  provider: ProviderId;
  apiStyle: ApiStyle;
  baseUrl: string;
  apiKey: string;
  model: string;
  language: ReviewLanguage;
  customInstructions: string;
  maxChars: number;
  autoAnalyze: boolean;
  ghesHosts: string[];
  githubPat: string;
  githubPats: Record<string, string>;
  mcpContextEnabled: boolean;
}

export interface RepoContext {
  host: string;
  owner: string;
  repo: string;
  ref?: string;
  sha?: string;
  pullNumber?: string;
  headSha?: string;
  baseSha?: string;
  path?: string;
  pageUrl?: string;
}

export interface VirtualPatchFile {
  path: string;
  original: string | null;
  content: string;
  deleted: boolean;
}

export interface VirtualPatchExport {
  host: string;
  owner: string;
  repo: string;
  ref: string;
  patch: string;
  files: VirtualPatchFile[];
  suggestions: Array<{ path: string; markdown: string }>;
}

export interface CacheStats {
  backend: "indexeddb" | "memory";
  entries: number;
  bytes: number;
  budgetBytes: number;
  hits: number;
  misses: number;
}

export interface Finding {
  id: string;
  path: string;
  line: number;
  endLine?: number;
  side: DiffSide;
  severity: Severity;
  category: string;
  title: string;
  explanation: string;
  suggestion: string;
  suggestedCode?: string;
}

export interface ReviewRequest {
  path: string;
  language?: string;
  mode: ReviewMode;
  content: string;
  startLine?: number;
  endLine?: number;
  repoContext?: RepoContext;
}

export interface ReviewResult {
  findings: Finding[];
  truncated: boolean;
  raw?: string;
  usedTools?: boolean;
  toolCalls?: number;
  patch?: VirtualPatchExport | null;
}

export interface ProviderErrorInfo {
  code:
    | "missing_key"
    | "invalid_key"
    | "rate_limit"
    | "not_found"
    | "network"
    | "permission"
    | "malformed"
    | "http"
    | "unknown";
  message: string;
  status?: number;
}

export type ChatRole = "user" | "assistant" | "system";

export type ChatActivityStatus = "running" | "done" | "error";

export interface ChatToolActivity {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: ChatActivityStatus;
  summary: string;
  output?: string;
}

export interface ChatPatchCard {
  path: string;
  added: number;
  removed: number;
  patch: string;
  suggestion?: string;
  deleted?: boolean;
}

export interface ChatMessageRecord {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: number;
  activities?: ChatToolActivity[];
  patches?: ChatPatchCard[];
  error?: boolean;
}

export interface ChatThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  context: RepoContext | null;
  messages: ChatMessageRecord[];
  overlay: Record<string, Record<string, { original: string | null; content: string; deleted: boolean }>>;
  toolsEnabled: boolean;
}

export interface ChatThreadSummary {
  id: string;
  title: string;
  updatedAt: number;
  context: RepoContext | null;
}

export type ChatEvent =
  | { type: "CHAT_EVENT"; kind: "activity"; threadId: string; activity: ChatToolActivity }
  | { type: "CHAT_EVENT"; kind: "assistant_delta"; threadId: string; text: string }
  | { type: "CHAT_EVENT"; kind: "turn_done"; threadId: string; thread: ChatThread }
  | { type: "CHAT_EVENT"; kind: "turn_error"; threadId: string; message: string }
  | { type: "CHAT_EVENT"; kind: "turn_aborted"; threadId: string; thread: ChatThread };

export type RuntimeMessage =
  | { type: "REVIEW"; payload: ReviewRequest }
  | { type: "TEST_CONNECTION" }
  | { type: "GET_SETTINGS" }
  | { type: "SAVE_SETTINGS"; payload: Partial<Settings> }
  | { type: "REGISTER_GHES"; hosts: string[] }
  | { type: "ANALYZE_ACTIVE_TAB" }
  | { type: "GET_CACHE_STATS" }
  | { type: "CLEAR_REPO_CACHE" }
  | { type: "GET_VIRTUAL_PATCH"; payload?: { host?: string; owner?: string; repo?: string; ref?: string } }
  | { type: "CLEAR_VIRTUAL_PATCH"; payload?: { host?: string; owner?: string; repo?: string; ref?: string } }
  | { type: "GITHUB_SESSION_FETCH"; url: string; accept?: string }
  | { type: "OPEN_CHAT"; payload?: { context?: RepoContext | null; threadId?: string; preferTab?: boolean } }
  | { type: "CHAT_BOOTSTRAP"; payload?: { threadId?: string } }
  | { type: "CHAT_LIST_THREADS" }
  | { type: "CHAT_CREATE_THREAD"; payload?: { context?: RepoContext | null } }
  | { type: "CHAT_SWITCH_THREAD"; payload: { threadId: string } }
  | { type: "CHAT_DELETE_THREAD"; payload: { threadId: string } }
  | { type: "CHAT_SEND"; payload: { threadId: string; text: string; toolsEnabled?: boolean } }
  | { type: "CHAT_STOP"; payload: { threadId: string } }
  | { type: "CHAT_SET_CONTEXT"; payload: { threadId: string; context: RepoContext | null } }
  | { type: "CHAT_DETECT_CONTEXT" }
  | { type: "CHAT_SET_TOOLS"; payload: { threadId: string; toolsEnabled: boolean } }
  | { type: "CHAT_CLEAR_PATCH"; payload: { threadId: string; path?: string } }
  | { type: "CHAT_GET_PATCH"; payload: { threadId: string } }
  | { type: "CHAT_EVENT"; kind: string };

export interface RuntimeResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ProviderErrorInfo | { code: string; message: string };
}

export interface SessionFetchResult {
  ok: boolean;
  status: number;
  body: string;
  contentType?: string;
  error?: string;
}
