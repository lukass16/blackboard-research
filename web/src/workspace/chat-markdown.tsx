import type { Run } from "@lilac/core/protocol";
import katex from "katex";
import { type ReactNode, useEffect, useState } from "react";
import { type HighlightSpan, languageFromFence } from "../viewers/highlight-lang";
import { middleEllipsis } from "./chat";
import { type ChatBlock, chatBlocks, type Inline, safeHref } from "./chat-markdown-core";
import type { InspectTarget } from "./inspect";
import { shownInspect } from "./inspect";

/** Channel markdown: one parser for Chat cards. */
export function ChatMarkdown({
  text,
  runs,
  threads = [],
  experimental,
  labelOf,
  onInspect,
}: {
  text: string;
  runs: Run[];
  /** Ids of the channel's threads. A `#id` that names one links to it. */
  threads?: readonly string[];
  experimental: boolean;
  labelOf: (target: InspectTarget, fallback: string) => string;
  onInspect: (target: InspectTarget) => void;
}) {
  const blocks = chatBlocks(text, runs, threads);
  return <div className="chat-md">{renderBlocks(blocks, experimental, labelOf, onInspect)}</div>;
}

function renderBlocks(
  blocks: ChatBlock[],
  experimental: boolean,
  labelOf: (target: InspectTarget, fallback: string) => string,
  onInspect: (target: InspectTarget) => void,
): ReactNode {
  return blocks.map((block, index) => {
    const key = `${block.kind}-${index}`;
    if (block.kind === "h") {
      const Tag = `h${block.level}` as "h1" | "h2" | "h3";
      return <Tag key={key}>{renderInlines(block.inlines, experimental, labelOf, onInspect)}</Tag>;
    }
    if (block.kind === "hr") return <hr key={key} />;
    if (block.kind === "math") {
      return (
        <div key={key} className="chat-md-math chat-md-math-block">
          {renderKatex(block.text, true)}
        </div>
      );
    }
    if (block.kind === "pre") {
      return <FencedCode key={key} code={block.code} lang={block.lang} />;
    }
    if (block.kind === "blockquote") {
      return (
        <blockquote key={key}>{renderBlocks(block.blocks, experimental, labelOf, onInspect)}</blockquote>
      );
    }
    if (block.kind === "table") {
      return (
        <div key={key} className="chat-md-table-wrap">
          <table>
            <thead>
              <tr>
                {block.header.map((cell, cellIndex) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: table cells are positional
                  <th key={cellIndex}>{renderInlines(cell, experimental, labelOf, onInspect)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: table rows are positional
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: table cells are positional
                    <td key={cellIndex}>{renderInlines(cell, experimental, labelOf, onInspect)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if (block.kind === "ul" || block.kind === "ol") {
      const List = block.kind === "ul" ? "ul" : "ol";
      const task = block.items.some((item) => item.checked !== undefined);
      return (
        <List key={key} className={task ? "chat-md-tasks" : undefined}>
          {block.items.map((item, itemIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: list items are positional
            <li key={itemIndex} className={item.checked !== undefined ? "chat-md-task" : undefined}>
              {item.checked !== undefined ? (
                <input type="checkbox" readOnly checked={item.checked} aria-hidden="true" tabIndex={-1} />
              ) : null}
              <span className="chat-md-li-body">
                {renderInlines(item.inlines, experimental, labelOf, onInspect)}
                {item.blocks.length > 0 ? renderBlocks(item.blocks, experimental, labelOf, onInspect) : null}
              </span>
            </li>
          ))}
        </List>
      );
    }
    if (block.kind === "p") {
      return <p key={key}>{renderInlines(block.inlines, experimental, labelOf, onInspect)}</p>;
    }
    return null;
  });
}

/**
 * A fenced block. The language chunk loads after paint. An unknown language, or a block past
 * the size cap, stays the plain text already on screen. Inline code never comes through here.
 */
function FencedCode({ code, lang }: { code: string; lang?: string }) {
  const key = languageFromFence(lang);
  const [spans, setSpans] = useState<HighlightSpan[] | null>(null);
  useEffect(() => {
    if (!key) {
      setSpans(null);
      return;
    }
    let cancelled = false;
    // A failed language chunk leaves the plain text that is already on screen.
    void import("../viewers/languages")
      .then(({ highlightSpans }) => highlightSpans(code, key))
      .then((next) => {
        if (!cancelled) setSpans(next);
      })
      .catch(() => {
        if (!cancelled) setSpans(null);
      });
    return () => {
      cancelled = true;
    };
  }, [code, key]);

  let body: ReactNode = code;
  if (spans) {
    const nodes: ReactNode[] = [];
    let offset = 0;
    for (const span of spans) {
      const at = offset;
      offset += span.text.length;
      nodes.push(
        span.className ? (
          <span key={at} className={span.className}>
            {span.text}
          </span>
        ) : (
          span.text
        ),
      );
    }
    body = nodes;
  }

  return (
    <pre data-lang={lang}>
      <code>{body}</code>
    </pre>
  );
}

function renderKatex(source: string, display: boolean): ReactNode {
  try {
    return (
      <span
        // KaTeX emits HTML spans only; source is agent text, not author HTML.
        // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX output is escaped math markup, not author HTML.
        dangerouslySetInnerHTML={{
          __html: katex.renderToString(source, { displayMode: display, throwOnError: false }),
        }}
      />
    );
  } catch {
    return <code>{source}</code>;
  }
}

function renderInlines(
  inlines: Inline[],
  experimental: boolean,
  labelOf: (target: InspectTarget, fallback: string) => string,
  onInspect: (target: InspectTarget) => void,
): ReactNode[] {
  return inlines.map((inline, index) => {
    const key = `${inline.kind}-${index}`;
    if (inline.kind === "bold") return <strong key={key}>{inline.text}</strong>;
    if (inline.kind === "italic") return <em key={key}>{inline.text}</em>;
    if (inline.kind === "code") return <code key={key}>{middleEllipsis(inline.text, 48)}</code>;
    if (inline.kind === "math") {
      return (
        <span key={key} className="chat-md-math">
          {renderKatex(inline.text, false)}
        </span>
      );
    }
    if (inline.kind === "link") {
      const href = safeHref(inline.href) ?? inline.href;
      if (!safeHref(inline.href)) return <span key={key}>{inline.text}</span>;
      return (
        <a key={key} className="chat-link" href={href} target="_blank" rel="noopener noreferrer">
          {inline.text}
        </a>
      );
    }
    if (inline.kind === "ref") {
      const label = labelOf(inline.target, inline.label);
      if (!shownInspect(inline.target, experimental)) return <span key={key}>{label}</span>;
      return (
        <button
          key={key}
          type="button"
          className="chat-ref"
          title={inline.title}
          onClick={() => onInspect(inline.target)}
        >
          {inline.target.kind === "file" ? middleEllipsis(label, 42) : label}
        </button>
      );
    }
    return <span key={key}>{inline.text}</span>;
  });
}
