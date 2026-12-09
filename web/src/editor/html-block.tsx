import { Node, type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fontFaces, frameCsp, themeVars } from "../theme/frame-style";

// The frame has an opaque origin, so it reports its own content height. Measure the body, not the
// document element: the document element is the frame's viewport, which would lock the height in place.
const reportHeight = `<script>
  const report = () => parent.postMessage({ lilacHeight: Math.ceil(document.body.getBoundingClientRect().height) }, "*");
  new ResizeObserver(report).observe(document.body);
  report();
</script>`;

/** The note's type, colors, and CSS variables, so a plot uses the theme instead of its own. */
function noteStyle(host: Element) {
  const root = getComputedStyle(document.documentElement);
  const text = getComputedStyle(host);
  const bg = root.getPropertyValue("--bg").trim() || "#101010";
  const fg = root.getPropertyValue("--text").trim() || "#f2f0ea";
  // Theme variables live in their own style tag. KaTeX @font-face rules are huge; if they share a
  // tag with :root, one bad face rule can drop the whole block and the frame falls back to white.
  return `<style>
    :root { ${themeVars()} color-scheme: dark; }
    html, body {
      margin: 0; overflow: hidden; scrollbar-width: none;
      background: ${bg}; color: ${fg};
      font-family: ${text.fontFamily}; font-size: ${text.fontSize}; font-weight: ${text.fontWeight}; line-height: ${text.lineHeight};
    }
    ::-webkit-scrollbar { display: none; }
  </style><style>${fontFaces()}</style>`;
}

/** Runs one note's HTML in a borderless iframe that sizes itself to the content. */
function HtmlFrame({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [style, setStyle] = useState<string>();
  const [height, setHeight] = useState(0);

  // Measure type from the note column, not the block wrapper, so the font and size match the prose.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuild srcdoc when the block HTML changes
  useLayoutEffect(() => {
    const host = frame.current?.closest(".note") ?? frame.current?.parentElement ?? document.body;
    setStyle(noteStyle(host));
  }, [html]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && typeof event.data?.lilacHeight === "number") {
        setHeight(event.data.lilacHeight);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // `allow-scripts` without `allow-same-origin` gives the frame an opaque origin, isolated from the app.
  return (
    <iframe
      ref={frame}
      title="HTML block"
      sandbox="allow-scripts"
      scrolling="no"
      srcDoc={style && `<!doctype html><head>${frameCsp()}${style}</head><body>${html}${reportHeight}</body>`}
      style={{ height }}
    />
  );
}

/** Live view of an HTML block: the rendered frame, plus a handle so it can be dragged like an image. */
function HtmlBlockView({ node, editor }: NodeViewProps) {
  const handle = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = handle.current;
    if (!el) return;
    // The iframe would swallow the drop, so it ignores the pointer until the drag ends.
    const beginDrag = () => {
      const note = editor.view.dom.parentElement;
      note?.classList.add("is-dragging");
      // Drop lands on the page, but dragend may fire on a node ProseMirror has already removed.
      const endDrag = () => {
        note?.classList.remove("is-dragging");
        document.removeEventListener("drop", endDrag);
        document.removeEventListener("dragend", endDrag);
        document.removeEventListener("mouseup", endDrag);
      };
      document.addEventListener("drop", endDrag);
      document.addEventListener("dragend", endDrag);
      document.addEventListener("mouseup", endDrag);
    };
    el.addEventListener("mousedown", beginDrag);
    return () => el.removeEventListener("mousedown", beginDrag);
  }, [editor]);

  return (
    <NodeViewWrapper className="html-block">
      <span
        ref={handle}
        className="block-handle"
        data-drag-handle=""
        contentEditable={false}
        title="Move block"
      />
      <HtmlFrame html={node.attrs.html as string} />
    </NodeViewWrapper>
  );
}

/**
 * One HTML block: an atom, like an image, so a later Notion adapter maps it to a single block.
 * The source stays the ```{html} fence; nothing here edits it.
 */
export const HtmlBlock = Node.create({
  name: "htmlBlock",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes: () => ({ html: { default: "" } }),

  parseHTML: () => [{ tag: "div[data-html-block]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-html-block": "" }],
  addNodeView: () => ReactNodeViewRenderer(HtmlBlockView),

  renderMarkdown: (node) => `\`\`\`{html}\n${node.attrs?.html ?? ""}\n\`\`\``,
});
