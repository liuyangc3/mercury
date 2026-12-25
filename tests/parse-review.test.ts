import { describe, expect, it } from "vitest";
import { parseReviewJson } from "../src/lib/parse-review";

describe("structured review JSON parsing", () => {
  it("parses a findings object", () => {
    const result = parseReviewJson(
      JSON.stringify({
        findings: [
          {
            line: 34,
            severity: "nit",
            title: "Clarify the sort",
            explanation: "Say most severe, then confirmed, first.",
            suggestion: "Update the comment.",
            suggestedCode: "const MAX_KEPT: usize = 10; // most severe, then confirmed",
          },
        ],
      }),
      "coreview.rs",
    );
    expect(result.recovered).toBe(false);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      path: "coreview.rs",
      line: 34,
      severity: "nit",
      side: "RIGHT",
    });
  });

  it("recovers JSON from a markdown fence", () => {
    const result = parseReviewJson(
      "Here you go:\n```json\n{\"findings\":[{\"line\":2,\"category\":\"security\",\"explanation\":\"Validate the token.\"}]}\n```",
      "auth.ts",
    );
    expect(result.findings[0]?.severity).toBe("security");
    expect(result.findings[0]?.line).toBe(2);
  });

  it("accepts a bare array and alternate field names", () => {
    const result = parseReviewJson(
      JSON.stringify([{ lineNumber: "8", type: "bug", message: "Off-by-one", fix: "Use < length" }]),
      "loop.ts",
    );
    expect(result.findings[0]).toMatchObject({
      line: 8,
      severity: "bug",
      explanation: "Off-by-one",
      suggestion: "Use < length",
    });
  });

  it("falls back to a readable note when JSON is malformed", () => {
    const result = parseReviewJson("The date check accepts 2026-13-45.", "day.rs");
    expect(result.recovered).toBe(true);
    expect(result.findings[0]?.explanation).toContain("2026-13-45");
  });

  it("returns no findings for empty model output", () => {
    expect(parseReviewJson("   ", "a.ts").findings).toEqual([]);
  });
});
