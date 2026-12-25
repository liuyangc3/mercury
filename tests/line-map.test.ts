import { describe, expect, it } from "vitest";
import {
  collectCodeLines,
  findFileContainers,
  findLineElement,
  serializeFileForReview,
} from "../src/lib/line-map";

function mount(html: string): void {
  document.body.innerHTML = html;
}

describe("GitHub DOM line mapping", () => {
  it("finds classic PR diff files and maps RIGHT-side lines", () => {
    mount(`
      <div class="file js-file" data-tagsearch-path="src/app.ts">
        <div class="file-header" data-path="src/app.ts"></div>
        <table class="diff-table"><tbody>
          <tr>
            <td class="blob-num" data-line-number="10"></td>
            <td class="blob-num blob-num-addition" data-line-number="10"></td>
            <td class="blob-code blob-code-addition"><span class="blob-code-inner">+const x = 1;</span></td>
          </tr>
          <tr>
            <td class="blob-num blob-num-deletion" data-line-number="11"></td>
            <td class="blob-num"></td>
            <td class="blob-code blob-code-deletion"><span class="blob-code-inner">-const y = 2;</span></td>
          </tr>
        </tbody></table>
      </div>
    `);

    const files = findFileContainers(document);
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("src/app.ts");
    const lines = collectCodeLines(files[0]!);
    expect(lines.some((line) => line.line === 10 && line.side === "RIGHT")).toBe(true);
    expect(findLineElement(files[0]!, 10, "RIGHT")).toBeTruthy();
    expect(serializeFileForReview(files[0]!)).toContain("R10|");
  });

  it("maps classic blob views by line id", () => {
    mount(`
      <div id="repo-content-pjax-container">
        <table class="highlight tab-size blob-wrapper">
          <tr>
            <td id="L12" class="blob-num js-line-number" data-line-number="12">12</td>
            <td id="LC12" class="blob-code blob-code-inner js-file-line">return true;</td>
          </tr>
        </table>
      </div>
    `);
    const files = findFileContainers(document);
    expect(files[0]?.kind).toBe("blob");
    expect(findLineElement(files[0]!, 12)?.textContent).toContain("return true");
    expect(serializeFileForReview(files[0]!)).toContain("12| return true;");
  });

  it("maps GitHub React blob lines and reads the hidden file textarea", () => {
    mount(`
      <textarea id="read-only-cursor-text-area" aria-label="file content">const a = 1;
const b = 2;</textarea>
      <div class="react-code-file-contents">
        <div data-line-number="1" class="react-line-number react-code-text">1</div>
        <div id="LC1" class="react-code-text react-file-line">const a = 1;</div>
        <div id="LC2" class="react-code-text react-file-line">const b = 2;</div>
      </div>
    `);
    const files = findFileContainers(document);
    expect(files[0]?.kind).toBe("blob");
    expect(findLineElement(files[0]!, 2)?.id).toBe("LC2");
    expect(serializeFileForReview(files[0]!)).toContain("2| const b = 2;");
  });

  it("deduplicates nested copilot-diff-entry and .file.js-file roots", () => {
    mount(`
      <copilot-diff-entry data-tagsearch-path="README">
        <div class="file js-file" data-tagsearch-path="README">
          <div class="file-header" data-path="README"></div>
          <table class="diff-table"><tbody>
            <tr>
              <td class="blob-num blob-num-addition" data-line-number="1">1</td>
              <td class="blob-code blob-code-addition"><span class="blob-code-inner">+# Hello</span></td>
            </tr>
          </tbody></table>
        </div>
      </copilot-diff-entry>
    `);
    const files = findFileContainers(document);
    expect(files).toHaveLength(1);
    expect(files[0]?.root.classList.contains("js-file")).toBe(true);
    expect(files[0]?.path).toBe("README");
  });

  it("supports newer React code line attributes", () => {
    mount(`
      <div data-testid="file-diff" data-path="src/new.ts">
        <div data-testid="file-diff-header">src/new.ts</div>
        <div class="react-code-line" data-line-number="4" data-side="right">
          <span class="react-code-text">hello()</span>
        </div>
      </div>
    `);
    const files = findFileContainers(document);
    expect(files[0]?.path).toBe("src/new.ts");
    expect(findLineElement(files[0]!, 4, "RIGHT")?.textContent).toContain("hello()");
  });
});
