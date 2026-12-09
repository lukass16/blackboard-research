import type { Paper } from "../../literature/types.js";

/** Longest page text cached, in characters. Past this the page is cut and says so. */
export const MAX_PAGE_CHARS = 120_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code =
        name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });

/**
 * HTML to Markdown, close enough for an agent to read: headings, links, lists, code, and paragraphs.
 * Navigation, scripts, and styles are dropped; `<main>` or `<article>` is preferred when the page has one.
 */
export function htmlToMarkdown(html: string, base: string): string {
  let body = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|head|nav|footer|aside|form)\b[\s\S]*?<\/\1>/gi, "");
  body = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(body)?.[2] ?? body;

  const markdown = body
    .replace(
      /<pre\b[^>]*>([\s\S]*?)<\/pre>/gi,
      (_, code: string) => `\n\n\`\`\`\n${code.replace(/<[^>]+>/g, "")}\n\`\`\`\n\n`,
    )
    .replace(
      /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_, level: string, text: string) => `\n\n${"#".repeat(Number(level))} ${text}\n\n`,
    )
    .replace(
      /<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_whole, href: string, text: string) => {
        try {
          return `[${text.replace(/<[^>]+>/g, "")}](${new URL(decode(href), base).href})`;
        } catch {
          return text;
        }
      },
    )
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|tr|ul|ol|table|blockquote)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");

  return decode(markdown)
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A fetched page as a cacheable source. The ref `link:<url>` is how the link finds its copy again. */
export function pagePaper(url: string, type: string, body: string): Paper {
  const html = type === "" || type.includes("html");
  const title = html ? /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] : /^#\s+(.+)$/m.exec(body)?.[1];
  const text = html ? htmlToMarkdown(body, url) : body.trim();
  const { hostname, pathname } = new URL(url);
  const clipped = text.length > MAX_PAGE_CHARS;
  return {
    ref: `link:${url}`,
    title:
      decode(title ?? "")
        .replace(/\s+/g, " ")
        .trim() || `${hostname}${pathname}`,
    authors: [],
    url,
    abstract: clipped
      ? `${text.slice(0, MAX_PAGE_CHARS)}\n\n(Cut here: the page is longer than lilac caches.)`
      : text,
  };
}
