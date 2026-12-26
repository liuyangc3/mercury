import { describe, expect, it } from "vitest";
import { applyPageTheme, detectTheme, observeThemeChanges } from "../src/content/theme";
import { refreshAnnotationThemes, renderFinding } from "../src/content/annotations";

describe("dark theme application", () => {
  it("detects GitHub dark mode from data-color-mode", () => {
    document.documentElement.setAttribute("data-color-mode", "dark");
    expect(detectTheme()).toBe("dark");
    document.documentElement.setAttribute("data-color-mode", "light");
    expect(detectTheme()).toBe("light");
  });

  it("applies dark theme tokens to the toolbar and per-file Mercury button", () => {
    document.documentElement.setAttribute("data-color-mode", "dark");
    document.body.innerHTML = `
      <div id="nit-ai-toolbar" class="nit-ai-toolbar"></div>
      <button class="nit-ai-file-btn" type="button">Mercury</button>
    `;
    expect(applyPageTheme()).toBe("dark");
    expect(document.getElementById("nit-ai-toolbar")?.dataset.theme).toBe("dark");
    expect(document.querySelector(".nit-ai-file-btn")?.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.dataset.nitAiTheme).toBe("dark");
  });

  it("updates theme when data-color-mode changes dynamically", async () => {
    document.documentElement.setAttribute("data-color-mode", "light");
    document.body.innerHTML = `<div id="nit-ai-toolbar" class="nit-ai-toolbar"></div>`;
    applyPageTheme();
    const seen: string[] = [];
    const observer = observeThemeChanges(() => {
      seen.push(applyPageTheme());
    });
    document.documentElement.setAttribute("data-color-mode", "dark");
    await new Promise((resolve) => setTimeout(resolve, 20));
    observer.disconnect();
    expect(seen).toContain("dark");
    expect(document.getElementById("nit-ai-toolbar")?.dataset.theme).toBe("dark");
  });

  it("refreshes inline finding cards after a theme toggle", () => {
    document.documentElement.setAttribute("data-color-mode", "light");
    document.body.innerHTML = `
      <table><tbody>
        <tr id="line"><td class="blob-code">const x = 1;</td></tr>
      </tbody></table>
    `;
    renderFinding(
      {
        id: "README:1:0",
        path: "README",
        line: 1,
        side: "RIGHT",
        severity: "nit",
        category: "nit",
        title: "Example",
        explanation: "Example finding",
        suggestion: "",
      },
      document.getElementById("line")!,
      { isDiff: true, onDismiss: () => undefined },
    );
    document.documentElement.setAttribute("data-color-mode", "dark");
    refreshAnnotationThemes("dark");
    const host = document.querySelector("[data-nit-ai-id='README:1:0']");
    const card = [...(host?.querySelectorAll("*") ?? [])]
      .map((node) => (node as HTMLElement).shadowRoot?.querySelector(".card"))
      .find(Boolean);
    expect(card?.getAttribute("data-theme")).toBe("dark");
  });
});
