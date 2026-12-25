import { beforeEach, describe, expect, it } from "vitest";
import {
  clearRememberedBlobSelection,
  currentSelectionRange,
  offsetsToLineRange,
  readBlobTextareaSelection,
  rememberBlobTextareaSelection,
  shouldIgnoreReviewHotkey,
} from "../src/lib/selection";

const PACKAGE_JSON = `{
  "name": "nit",
  "version": "1.19.1",
  "private": true,
  "description": "Keyboard-first review"
}`;

function mountBlob(): HTMLTextAreaElement {
  document.body.innerHTML = `
    <textarea id="read-only-cursor-text-area" aria-label="file content">${PACKAGE_JSON}</textarea>
    <div class="react-code-file-contents">
      <div id="LC1" class="react-file-line">{</div>
      <div id="LC2" class="react-file-line">  "name": "nit",</div>
      <div id="LC3" class="react-file-line">  "version": "1.19.1",</div>
      <div id="LC4" class="react-file-line">  "private": true,</div>
    </div>
  `;
  return document.querySelector<HTMLTextAreaElement>("#read-only-cursor-text-area")!;
}

describe("React blob selection mapping", () => {
  beforeEach(() => {
    clearRememberedBlobSelection();
  });

  it("maps textarea offsets for lines 2-4", () => {
    const start = PACKAGE_JSON.indexOf('  "name"');
    const end = PACKAGE_JSON.indexOf('  "description"');
    expect(offsetsToLineRange(PACKAGE_JSON, start, end)).toEqual({ startLine: 2, endLine: 4 });
  });

  it("reads the blob textarea selection instead of window.getSelection", () => {
    const textarea = mountBlob();
    const start = textarea.value.indexOf('  "name"');
    const end = textarea.value.indexOf('  "description"');
    textarea.focus();
    textarea.setSelectionRange(start, end);
    const range = readBlobTextareaSelection();
    expect(range).toMatchObject({ startLine: 2, endLine: 4 });
    expect(currentSelectionRange()).toMatchObject({ startLine: 2, endLine: 4 });
  });

  it("keeps the last textarea selection after focus moves away", () => {
    const textarea = mountBlob();
    const start = textarea.value.indexOf('  "name"');
    const end = textarea.value.indexOf('  "description"');
    textarea.setSelectionRange(start, end);
    rememberBlobTextareaSelection(textarea);
    textarea.setSelectionRange(0, 0);
    expect(currentSelectionRange()).toMatchObject({ startLine: 2, endLine: 4 });
  });

  it("allows Alt+I on the blob textarea and still ignores comment fields", () => {
    const textarea = mountBlob();
    const comment = document.createElement("textarea");
    comment.className = "js-comment-field";
    expect(shouldIgnoreReviewHotkey(textarea)).toBe(false);
    expect(shouldIgnoreReviewHotkey(comment)).toBe(true);
  });
});
