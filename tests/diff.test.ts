import { describe, expect, it } from "vitest";
import { formatDiffForReview, mapFindingLine, numberFileLines, parseUnifiedDiff } from "../src/lib/diff";

const PATCH = `diff --git a/src/day.rs b/src/day.rs
--- a/src/day.rs
+++ b/src/day.rs
@@ -349,4 +349,5 @@
 fn is_day(s: &str) -> bool {
-    s.len() == 10
+    s.len() == 10 && s.contains('-')
+    // extra
 }
`;

describe("diff and code line mapping", () => {
  it("assigns old and new line numbers across a hunk", () => {
    const parsed = parseUnifiedDiff(PATCH);
    const deleted = parsed.find((line) => line.kind === "del");
    const added = parsed.filter((line) => line.kind === "add");
    expect(deleted).toMatchObject({ text: "    s.len() == 10", oldLine: 350 });
    expect(added[0]).toMatchObject({ text: "    s.len() == 10 && s.contains('-')", newLine: 350 });
    expect(added[1]).toMatchObject({ newLine: 351 });
  });

  it("maps a finding line onto the parsed diff", () => {
    const parsed = parseUnifiedDiff(PATCH);
    expect(mapFindingLine(parsed, 350, "RIGHT")?.kind).toBe("add");
    expect(mapFindingLine(parsed, 350, "LEFT")?.kind).toBe("del");
  });

  it("formats numbered file content and review diffs", () => {
    expect(numberFileLines("a\nb", 10)).toBe("10| a\n11| b");
    expect(formatDiffForReview("src/day.rs", PATCH)).toContain("+350|");
  });
});
