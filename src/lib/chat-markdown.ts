const SAFE_LINK = /^(https?:|mailto:)/i;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(text: string): string {
  const codes: string[] = [];
  const withCodes = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    const index = codes.length;
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${index}\u0000`;
  });
  let html = escapeHtml(withCodes);
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(^|[^\w])__([^_\n]+)__(?!\w)/g, "$1<strong>$2</strong>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  html = html.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>");
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, href: string) => {
    const decoded = href.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
    if (!SAFE_LINK.test(decoded)) return label;
    return `<a href="${escapeHtml(decoded)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  return html.replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codes[Number(index)] ?? "");
}

export function renderThreadItemHtml(title: string, contextLabel: string): string {
  return `${escapeHtml(title)}<small>${escapeHtml(contextLabel)}</small>`;
}

export function renderChatBootErrorHtml(message: string): string {
  return `<div class="empty"><h2>Could not open chat</h2><p>${escapeHtml(message)}</p></div>`;
}

function flushParagraph(lines: string[], out: string[]): void {
  if (lines.length === 0) return;
  out.push(`<p>${renderInline(lines.join(" "))}</p>`);
  lines.length = 0;
}

function flushList(items: string[], ordered: boolean, out: string[]): void {
  if (items.length === 0) return;
  const tag = ordered ? "ol" : "ul";
  out.push(`<${tag}>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</${tag}>`);
  items.length = 0;
}

export function renderMarkdown(source: string): string {
  const text = source.replace(/\r\n/g, "\n");
  const fences: string[] = [];
  const withPlaceholders = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_match, lang: string, code: string) => {
    const language = lang.trim();
    const body = code.replace(/\n$/, "");
    const index = fences.length;
    fences.push(
      `<div class="md-code"><div class="md-code-bar"><span class="md-code-lang">${escapeHtml(language || "code")}</span><button type="button" class="md-copy" data-copy="${escapeHtml(body)}">Copy</button></div><pre><code>${escapeHtml(body)}</code></pre></div>`,
    );
    return `\n\n%%FENCE${index}%%\n\n`;
  });

  const lines = withPlaceholders.split("\n");
  const out: string[] = [];
  const paragraph: string[] = [];
  const listItems: string[] = [];
  let listOrdered = false;

  const flushAll = () => {
    flushParagraph(paragraph, out);
    flushList(listItems, listOrdered, out);
  };

  for (const raw of lines) {
    const line = raw;
    const fence = line.trim().match(/^%%FENCE(\d+)%%$/);
    if (fence) {
      flushAll();
      out.push(fences[Number(fence[1])] ?? "");
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = heading[1]!.length;
      out.push(`<h${level}>${renderInline(heading[2]!)}</h${level}>`);
      continue;
    }

    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    if (unordered) {
      flushParagraph(paragraph, out);
      if (listItems.length && listOrdered) flushList(listItems, true, out);
      listOrdered = false;
      listItems.push(unordered[1]!);
      continue;
    }

    const ordered = line.match(/^\s*\d+\.\s+(.+)$/);
    if (ordered) {
      flushParagraph(paragraph, out);
      if (listItems.length && !listOrdered) flushList(listItems, false, out);
      listOrdered = true;
      listItems.push(ordered[1]!);
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    if (listItems.length) flushList(listItems, listOrdered, out);
    paragraph.push(line.trim());
  }

  flushAll();
  return out.join("");
}

export function renderPlainMessage(source: string): string {
  return `<p>${escapeHtml(source).replace(/\n/g, "<br>")}</p>`;
}
