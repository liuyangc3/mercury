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
}

export interface ReviewResult {
  findings: Finding[];
  truncated: boolean;
  raw?: string;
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
  | { type: "ANALYZE_ACTIVE_TAB" };

export interface RuntimeResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ProviderErrorInfo | { code: string; message: string };
}
