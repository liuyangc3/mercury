export const THEME_ATTRIBUTE_FILTER = ["data-color-mode", "data-dark-theme", "data-light-theme"];

export function detectTheme(): "light" | "dark" {
  const mode = document.documentElement.getAttribute("data-color-mode");
  if (mode === "dark") return "dark";
  if (mode === "light") return "light";
  if (mode === "auto" || !mode) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  const theme = document.documentElement.getAttribute("data-dark-theme");
  if (theme && document.documentElement.getAttribute("data-color-mode") !== "light") {
    if (window.matchMedia("(prefers-color-scheme: dark)").matches) return "dark";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyPageTheme(): "light" | "dark" {
  const theme = detectTheme();
  document.documentElement.dataset.nitAiTheme = theme;
  document.querySelectorAll<HTMLElement>("#nit-ai-toolbar, .nit-ai-file-btn, .nit-ai-selection-bar").forEach((element) => {
    element.dataset.theme = theme;
  });
  return theme;
}

export function observeThemeChanges(onChange: () => void): MutationObserver {
  const observer = new MutationObserver(() => onChange());
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: THEME_ATTRIBUTE_FILTER,
  });
  return observer;
}
