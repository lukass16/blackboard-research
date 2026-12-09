/** YAML frontmatter is linking metadata. The editor may show it, and the write path keeps the bytes. */

// The header is the leading `---` block. A blank line under it is part of the prefix: TipTap drops it.
const FRONTMATTER = /^---\n[\s\S]*?\n---(?:\n|$)/;

export function splitFrontmatter(markdown: string): { frontmatter: string; body: string } {
  const match = FRONTMATTER.exec(markdown);
  if (!match) return { frontmatter: "", body: markdown };
  return { frontmatter: match[0], body: markdown.slice(match[0].length) };
}

/** Prefix (header, untouched) and the body the editor actually edits. */
export function splitNote(markdown: string): { prefix: string; body: string } {
  const { frontmatter, body } = splitFrontmatter(markdown);
  if (!frontmatter) return { prefix: "", body: markdown };
  const leading = /^\n*/.exec(body)?.[0] ?? "";
  return { prefix: frontmatter + leading, body: body.slice(leading.length) };
}

/** Body from the editor, with the original prefix put back in front. A note ends with one newline. */
export function joinNote(prefix: string, bodyMarkdown: string): string {
  if (bodyMarkdown === "") return prefix;
  return `${prefix}${bodyMarkdown.replace(/\n+$/, "")}\n`;
}

/** Keep the on-disk header. The edited body may follow a header the editor echoed or altered. */
export function keepFrontmatter(existing: string, incoming: string): string {
  const frontmatter = splitFrontmatter(existing).frontmatter;
  if (!frontmatter) return incoming;
  return frontmatter + splitFrontmatter(incoming).body;
}
