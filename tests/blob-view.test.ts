import { describe, expect, it } from "vitest";
import { findBlobCodeViewControl } from "../src/lib/blob-view";

describe("Markdown preview Code-view switch", () => {
  it("selects the blob File view Code button and ignores the repo nav link", () => {
    document.body.innerHTML = `
      <nav>
        <a data-tab-item="code" href="/sidwebworks/nit">Code</a>
      </nav>
      <ul aria-label="File view">
        <li><button type="button" aria-pressed="true">Preview</button></li>
        <li><button type="button" aria-pressed="false" id="blob-code">Code</button></li>
        <li><button type="button">Blame</button></li>
      </ul>
      <article class="markdown-body"><h1>nit</h1></article>
    `;

    const control = findBlobCodeViewControl(document);
    expect(control?.id).toBe("blob-code");
    expect(control?.tagName).toBe("BUTTON");
    expect(document.querySelector('a[data-tab-item="code"]')).toBeTruthy();
  });

  it("does not fall back to a Code link that navigates away from the blob", () => {
    document.body.innerHTML = `
      <nav>
        <a data-tab-item="code" href="/sidwebworks/nit">Code</a>
      </nav>
      <article class="markdown-body"><h1>nit</h1></article>
    `;
    expect(findBlobCodeViewControl(document)).toBeNull();
  });
});
