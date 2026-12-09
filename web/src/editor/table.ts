import { Table } from "@tiptap/extension-table";

const delimiters = { left: ":---", center: ":---:", right: "---:" };

/**
 * GFM pipe table (MyST reads the same syntax). The stock extension pads columns to equal width,
 * adds blank lines and drops `|` inside cells, so a save would rewrite the file. This one writes
 * the compact form an agent writes: `| a | b |`.
 */
export const MarkdownTable = Table.extend({
  renderMarkdown: (node, helpers) => {
    const rows = (node.content ?? []).map((row) =>
      (row.content ?? []).map((cell) =>
        (cell.content ?? [])
          .map((block) => helpers.renderChildren(block.content ?? []).replace(/(?<!\\)\|/g, "\\|"))
          .join("<br>"),
      ),
    );
    const header = node.content?.[0]?.content ?? [];
    const align = header.map((cell) => delimiters[cell.attrs?.align as keyof typeof delimiters] ?? "---");
    const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
    return [line(rows[0] ?? []), line(align), ...rows.slice(1).map(line)].join("\n");
  },
});
