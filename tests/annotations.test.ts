import { describe, expect, it } from "vitest";
import { findingAlreadyMounted, renderFinding } from "../src/content/annotations";

function mountLine(): HTMLElement {
  document.body.innerHTML = `
    <table><tbody>
      <tr id="line"><td class="blob-num" data-line-number="1">1</td><td class="blob-code">hello</td></tr>
    </tbody></table>
  `;
  return document.getElementById("line")!;
}

function cardFromHost(host: Element | null): HTMLElement | null {
  if (!host) return null;
  const nodes = [host, ...host.querySelectorAll("*")];
  for (const node of nodes) {
    const card = (node as HTMLElement).shadowRoot?.querySelector<HTMLElement>(".card");
    if (card) return card;
  }
  return null;
}

describe("inline finding cards", () => {
  it("does not treat a finding as mounted until it is rendered", () => {
    mountLine();
    expect(findingAlreadyMounted("README:1:0")).toBe(false);
  });

  it("keeps Expand and Dismiss available after Collapse", () => {
    const line = mountLine();
    let dismissed = "";
    const rendered = renderFinding(
      {
        id: "README:1:0",
        path: "README",
        line: 1,
        side: "RIGHT",
        severity: "bug",
        category: "bug",
        title: "Duplicate card",
        explanation: "This card should stay controllable when collapsed.",
        suggestion: "Keep the header actions visible.",
      },
      line,
      {
        isDiff: true,
        onDismiss: (id) => {
          dismissed = id;
        },
      },
    );

    expect(findingAlreadyMounted("README:1:0")).toBe(true);
    const card = cardFromHost(rendered.host);
    expect(card).toBeTruthy();
    card!.querySelector<HTMLButtonElement>(".collapse-toggle")!.click();
    expect(card!.classList.contains("collapsed")).toBe(true);
    expect(card!.querySelector(".collapse-toggle")?.textContent).toBe("Expand");
    expect(card!.querySelector(".dismiss-toggle")?.textContent).toBe("Dismiss");
    expect(getComputedStyle(card!.querySelector(".header-actions")!).display).not.toBe("none");

    card!.querySelector<HTMLButtonElement>(".collapse-toggle")!.click();
    expect(card!.classList.contains("collapsed")).toBe(false);
    expect(card!.querySelector(".collapse-toggle")?.textContent).toBe("Collapse");

    card!.querySelector<HTMLElement>(".top")!.click();
    expect(card!.classList.contains("collapsed")).toBe(true);

    card!.querySelector<HTMLButtonElement>(".dismiss-toggle")!.click();
    expect(dismissed).toBe("README:1:0");
    expect(findingAlreadyMounted("README:1:0")).toBe(false);
  });
});
