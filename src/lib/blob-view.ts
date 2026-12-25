const CODE_CONTROL_SCOPES = [
  '[aria-label="File view"]',
  "#repos-sticky-header [aria-label='File view']",
  ".react-blob-view-header-sticky [aria-label='File view']",
  ".react-blob-sticky-header [aria-label='File view']",
  "[data-testid='blob-header'] [aria-label='File view']",
];

function isSafeBlobCodeControl(element: HTMLElement): boolean {
  if (element.closest("nav")) return false;
  if (element.hasAttribute("data-tab-item") || element.closest("[data-tab-item]")) return false;
  if (element instanceof HTMLAnchorElement) {
    const href = element.getAttribute("href") ?? "";
    if (!href || href === location.pathname || href.startsWith("#")) return true;
    try {
      const next = new URL(href, location.href);
      return next.pathname === location.pathname;
    } catch {
      return false;
    }
  }
  return element.tagName === "BUTTON" || element.getAttribute("role") === "tab";
}

export function findBlobCodeViewControl(root: ParentNode = document): HTMLElement | null {
  for (const selector of CODE_CONTROL_SCOPES) {
    const scope = root.querySelector(selector);
    if (!scope) continue;
    const controls = [...scope.querySelectorAll<HTMLElement>("button, [role='tab']")];
    const match = controls.find((control) => control.textContent?.trim() === "Code" && isSafeBlobCodeControl(control));
    if (match) return match;
  }
  return null;
}

export function isMarkdownPreviewVisible(root: ParentNode = document): boolean {
  return Boolean(root.querySelector(".markdown-body, article.markdown-body"));
}
