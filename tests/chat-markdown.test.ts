import { describe, expect, it } from "vitest";
import { cardsFromPatchFiles, overlayHasPath, patchLineStats, renderPatchCardHtml, renderUnifiedDiffHtml } from "../src/lib/chat-diff";
import { escapeHtml, renderChatBootErrorHtml, renderMarkdown, renderThreadItemHtml } from "../src/lib/chat-markdown";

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

  it("protects inline code and snake_case identifiers from emphasis regexes", () => {
    const html = renderMarkdown("Use `UNIQUE_UTIL_TOKEN` and snake_case_var_name with _italic_ and __bold__.");
    expect(html).toContain("<code>UNIQUE_UTIL_TOKEN</code>");
    expect(html).not.toContain("<code>UNIQUE<em>UTIL</em>TOKEN</code>");
    expect(html).toContain("snake_case_var_name");
    expect(html).not.toContain("snake<em>case</em>var");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<strong>bold</strong>");
  });

  it("escapes thread titles, context badges, and boot errors before innerHTML", () => {
    const payload = `<img src=x data-title-xss='1'> Hello`;
    const threadHtml = renderThreadItemHtml(payload, payload);
    expect(threadHtml).toContain("&lt;img src=x data-title-xss=&#39;1&#39;&gt; Hello");
    expect(threadHtml).not.toContain("<img src=x");
    const errorHtml = renderChatBootErrorHtml(payload);
    expect(errorHtml).toContain("&lt;img src=x data-title-xss=&#39;1&#39;&gt; Hello");
    expect(errorHtml).not.toContain("<img src=x");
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
    const cleared = renderPatchCardHtml(cards[0]!, { cleared: true });
    expect(cleared).toContain("Cleared");
    expect(cleared).toContain("disabled");
    expect(cleared).toContain("patch-card cleared");
    expect(overlayHasPath({ "github.com|acme/app|main": { "src/a.ts": {} } }, "src/a.ts")).toBe(true);
    expect(overlayHasPath({}, "src/a.ts")).toBe(false);
  });
});
