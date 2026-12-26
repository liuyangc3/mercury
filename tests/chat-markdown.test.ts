import { describe, expect, it } from "vitest";
import { cardsFromPatchFiles, patchLineStats, renderPatchCardHtml, renderUnifiedDiffHtml } from "../src/lib/chat-diff";
import { escapeHtml, renderMarkdown } from "../src/lib/chat-markdown";

describe("safe markdown and diff rendering", () => {
  it("escapes HTML and renders headings, lists, emphasis, code, and links", () => {
    const html = renderMarkdown(
      [
        "# Title",
        "",
        "Hello **world** and *friends* with `code`.",
        "",
        "- one",
        "- two",
        "",
        "See [docs](https://example.com) and [bad](javascript:alert(1)).",
        "",
        "```ts",
        "const x = 1 < 2;",
        "```",
        "",
        "<script>alert(1)</script>",
      ].join("\n"),
    );
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>world</strong>");
    expect(html).toContain("<em>friends</em>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain("javascript:alert");
    expect(html).toContain("md-code-lang");
    expect(html).toContain("Copy");
    expect(html).toContain("const x = 1 &lt; 2;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("escapes raw HTML helper input", () => {
    expect(escapeHtml(`<img src=x onerror=alert(1)>`)).toBe("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("renders color-coded unified diffs and patch cards", () => {
    const stats = patchLineStats("a\nb\n", "a\nc\n");
    expect(stats).toEqual({ added: 1, removed: 1 });
    const cards = cardsFromPatchFiles([
      { path: "src/a.ts", original: "a\nb\n", content: "a\nc\n", deleted: false },
    ]);
    expect(cards[0]?.added).toBe(1);
    const html = renderPatchCardHtml(cards[0]!);
    expect(html).toContain("src/a.ts");
    expect(html).toContain("+1");
    expect(html).toContain("-1");
    expect(html).toContain("Copy patch");
    expect(html).toContain("Export .patch");
    expect(html).toContain("Copy GitHub suggestion");
    expect(html).toContain("Undo / Clear patch");
    expect(renderUnifiedDiffHtml(cards[0]!.patch)).toContain("diff-add");
    expect(renderUnifiedDiffHtml(cards[0]!.patch)).toContain("diff-del");
  });
});
