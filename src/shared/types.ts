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
  | { type: "GITHUB_SESSION_FETCH"; url: string; accept?: string };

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
