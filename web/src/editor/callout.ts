import { Node } from "@tiptap/react";

const icons: Record<string, string> = {
  note: "📝",
  tip: "💡",
  hint: "💡",
  important: "📌",
  warning: "⚠️",
  caution: "⚠️",
  danger: "⛔",
};

/** MyST admonition (`:::{note}` … `:::`), shown as a Notion callout. Its body is ordinary blocks. */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",

  addAttributes: () => ({ kind: { default: "note" } }),

  renderHTML: ({ node }) => [
    "aside",
    { class: "callout", "data-kind": node.attrs.kind },
    ["span", { class: "callout-icon", contenteditable: "false" }, icons[node.attrs.kind] ?? "💡"],
    ["div", 0],
  ],

  markdownTokenizer: {
    name: "callout",
    level: "block",
    start: (src) => src.indexOf(":::{"),
    tokenize: (src, _tokens, lexer) => {
      const match = src.match(/^:::\{(\w+)\}\n([\s\S]*?)\n:::(\n|$)/);
      if (match)
        return { type: "callout", raw: match[0], kind: match[1], tokens: lexer.blockTokens(`${match[2]}\n`) };
    },
  },
  parseMarkdown: (token, helpers) =>
    helpers.createNode("callout", { kind: token.kind }, helpers.parseChildren(token.tokens ?? [])),
  renderMarkdown: (node, helpers) =>
    `:::{${node.attrs?.kind}}\n${helpers.renderChildren(node.content ?? [])}\n:::`,
});
