import { MAX_FINDINGS } from "../shared/defaults";
import type { DiffSide, Finding, Severity } from "../shared/types";

const SEVERITIES: Severity[] = ["bug", "security", "performance", "nit", "readability"];

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Math.trunc(Number(value));
  }
  return undefined;
}

function normalizeSeverity(value: unknown, category: string): Severity {
  const raw = asString(value).toLowerCase();
  if (SEVERITIES.includes(raw as Severity)) return raw as Severity;
  const cat = category.toLowerCase();
  if (SEVERITIES.includes(cat as Severity)) return cat as Severity;
  if (raw.includes("sec") || cat.includes("sec")) return "security";
  if (raw.includes("perf") || cat.includes("perf")) return "performance";
  if (raw.includes("bug") || raw.includes("error") || cat.includes("bug")) return "bug";
  if (raw.includes("read") || cat.includes("read")) return "readability";
  return "nit";
}

function normalizeSide(value: unknown): DiffSide {
  const raw = asString(value).toUpperCase();
  return raw === "LEFT" || raw === "OLD" || raw === "L" ? "LEFT" : "RIGHT";
}

function extractJsonCandidate(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) return fence[1].trim();

  const firstObj = trimmed.indexOf("{");
  const firstArr = trimmed.indexOf("[");
  let start = -1;
  if (firstObj === -1) start = firstArr;
  else if (firstArr === -1) start = firstObj;
  else start = Math.min(firstObj, firstArr);
  if (start === -1) return null;

  const opener = trimmed[start];
  const closer = opener === "{" ? "}" : "]";
  const end = trimmed.lastIndexOf(closer);
  if (end <= start) return null;
  return trimmed.slice(start, end + 1);
}

function coerceFindings(payload: unknown, path: string): Finding[] {
  let list: unknown[] = [];
  if (Array.isArray(payload)) {
    list = payload;
  } else if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.findings)) list = record.findings;
    else if (Array.isArray(record.issues)) list = record.issues;
    else if (Array.isArray(record.comments)) list = record.comments;
    else if (Array.isArray(record.suggestions)) list = record.suggestions;
  }

  const findings: Finding[] = [];
  for (const [index, item] of list.entries()) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const line = asNumber(row.line) ?? asNumber(row.lineNumber) ?? asNumber(row.startLine) ?? 1;
    const endLine = asNumber(row.endLine) ?? asNumber(row.end_line);
    const category = asString(row.category) || asString(row.type) || asString(row.severity) || "nit";
    const title = asString(row.title) || asString(row.summary) || category;
    const explanation =
      asString(row.explanation) || asString(row.message) || asString(row.comment) || asString(row.body);
    const suggestion = asString(row.suggestion) || asString(row.fix) || asString(row.recommendation);
    const suggestedCode = asString(row.suggestedCode) || asString(row.suggested_code) || asString(row.code);
    if (!explanation && !suggestion && !title) continue;
    findings.push({
      id: `${path}:${line}:${index}`,
      path,
      line: Math.max(1, line),
      endLine: endLine && endLine >= line ? endLine : undefined,
      side: normalizeSide(row.side),
      severity: normalizeSeverity(row.severity, category),
      category,
      title,
      explanation: explanation || title,
      suggestion,
      suggestedCode: suggestedCode || undefined,
    });
    if (findings.length >= MAX_FINDINGS) break;
  }
  return findings;
}

export function parseReviewJson(text: string, path: string): { findings: Finding[]; recovered: boolean } {
  const candidate = extractJsonCandidate(text);
  if (candidate) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      return { findings: coerceFindings(parsed, path), recovered: candidate !== text.trim() };
    } catch {
      // Fall through to a readable fallback finding.
    }
  }

  const fallback = text.trim();
  if (!fallback) {
    return { findings: [], recovered: true };
  }

  return {
    findings: [
      {
        id: `${path}:fallback`,
        path,
        line: 1,
        side: "RIGHT",
        severity: "nit",
        category: "review",
        title: "Review notes",
        explanation: fallback.slice(0, 2000),
        suggestion: "",
      },
    ],
    recovered: true,
  };
}
