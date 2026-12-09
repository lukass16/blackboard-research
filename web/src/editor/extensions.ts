import { CodeBlock } from "@tiptap/extension-code-block";
import { Mathematics } from "@tiptap/extension-mathematics";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { Callout } from "./callout";
import { Cite } from "./cite";
import { HtmlBlock } from "./html-block";
import { MarkdownTable } from "./table";

/** What a note can contain. Each block is its own node type, so the document maps onto Notion blocks. */
export const noteExtensions = [
  StarterKit.configure({ codeBlock: false }),
  // A ```{html} fence is an html block; every other fence stays code.
  CodeBlock.extend({
    parseMarkdown(token, helpers) {
      if (token.lang === "{html}") return helpers.createNode("htmlBlock", { html: token.text ?? "" });
      return helpers.createNode(
        "codeBlock",
        { language: token.lang || null },
        token.text ? [helpers.createTextNode(token.text)] : [],
      );
    },
  }),
  HtmlBlock,
  Callout,
  Cite,
  // GFM pipe tables, which MyST also reads. Cells hold inline text and math.
  MarkdownTable,
  TableRow,
  TableHeader,
  TableCell,
  Markdown,
  Mathematics,
];
