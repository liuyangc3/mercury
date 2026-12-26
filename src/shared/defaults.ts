import type { ProviderId, Settings } from "./types";

export const PROVIDER_PRESETS: Record<
  ProviderId,
  { label: string; baseUrl: string; apiStyle: Settings["apiStyle"]; model: string; hint: string }
> = {
  litellm: {
    label: "LiteLLM / OpenAI-compatible",
    baseUrl: "http://localhost:4000/v1",
    apiStyle: "openai",
    model: "gpt-4o-mini",
    hint: "Any LiteLLM alias works, e.g. gpt-4o-mini, claude-sonnet, or a local model name.",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiStyle: "openai",
    model: "gpt-4o-mini",
    hint: "Uses the OpenAI Chat Completions API.",
  },
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    apiStyle: "anthropic",
    model: "claude-3-5-sonnet-latest",
    hint: "Uses the Anthropic Messages API.",
  },
  custom: {
    label: "Custom",
    baseUrl: "http://localhost:4000/v1",
    apiStyle: "openai",
    model: "gpt-4o-mini",
    hint: "Point at any OpenAI-compatible proxy or Anthropic-compatible gateway.",
  },
};

export const DEFAULT_SETTINGS: Settings = {
  provider: "litellm",
  apiStyle: "openai",
  baseUrl: PROVIDER_PRESETS.litellm.baseUrl,
  apiKey: "",
  model: PROVIDER_PRESETS.litellm.model,
  language: "auto",
  customInstructions: "",
  maxChars: 80_000,
  autoAnalyze: false,
  ghesHosts: [],
  githubPat: "",
  githubPats: {},
  mcpContextEnabled: true,
};

export const MAX_FINDINGS = 8;
export const REPO_CACHE_BUDGET_BYTES = 50 * 1024 * 1024;
export const REPO_CACHE_BRANCH_TTL_MS = 5 * 60 * 1000;
export const REPO_CACHE_REF_TTL_MS = 60 * 1000;
export const MAX_REPO_FILE_BYTES = 1_000_000;
export const MAX_TOOL_STEPS = 6;
export const MAX_TOOL_CALLS = 16;
export const MAX_TOOL_RESULT_CHARS = 24_000;
