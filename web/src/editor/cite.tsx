import { Node, type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { MouseEvent } from "react";
import { authorsShort, useSources } from "./sources";

/** The card opens below the citation; it flips above only when the window has no room beneath. */
const placeCard = (event: MouseEvent<HTMLElement>) => {
  const ref = event.currentTarget;
  ref.dataset.above = String(window.innerHeight - ref.getBoundingClientRect().bottom < 170);
};

/** One citation, `[Lovelace et al., 2021]`. Hover shows the title, authors, and year. */
function CiteView({ node }: NodeViewProps) {
  const sources = useSources();
  const ids = String(node.attrs.ids)
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return (
    <NodeViewWrapper as="span" className="cite" contentEditable={false}>
      [
      {ids.map((id, index) => {
        const source = sources.find((item) => item.id === id);
        return (
          <span key={id}>
            {index > 0 ? "; " : null}
            {source ? (
              <span className="cite-ref" role="doc-biblioref" tabIndex={0} onMouseEnter={placeCard}>
                {authorsShort(source.authors)}
                {source.year ? `, ${source.year}` : ""}
                <span className="cite-card">
                  <span className="cite-title">{source.title}</span>
                  <span className="cite-meta">
                    {source.authors.join(", ")}
                    {source.year ? ` (${source.year})` : ""}
                  </span>
                </span>
              </span>
            ) : (
              // Not a cached source: shown struck through, and the core refuses to save it.
              <span className="cite-ref unknown" role="doc-biblioref" tabIndex={0} onMouseEnter={placeCard}>
                {id}
                <span className="cite-card">
                  <span className="cite-title">Not a cached source</span>
                </span>
              </span>
            )}
          </span>
        );
      })}
      ]
    </NodeViewWrapper>
  );
}

/** MyST `{cite}`id`` role. An inline atom; the markdown keeps the role exactly as written. */
export const Cite = Node.create({
  name: "cite",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes: () => ({ ids: { default: "" }, variant: { default: "" } }),

  parseHTML: () => [{ tag: "span[data-cite]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", { ...HTMLAttributes, "data-cite": "" }],
  addNodeView: () => ReactNodeViewRenderer(CiteView),

  markdownTokenizer: {
    name: "cite",
    level: "inline",
    start: (src) => src.indexOf("{cite"),
    tokenize: (src) => {
      const match = src.match(/^\{cite(?::([pt]))?\}`([^`\n]+)`/);
      if (match) return { type: "cite", raw: match[0], variant: match[1] ?? "", ids: match[2] };
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("cite", { ids: token.ids, variant: token.variant }),
  renderMarkdown: (node) =>
    `{cite${node.attrs?.variant ? `:${node.attrs.variant}` : ""}}\`${node.attrs?.ids}\``,
});
