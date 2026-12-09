import type { Cell, Column, Table, WidgetOp } from "@lilac/core/widgets";
import { useState } from "react";
import { Icon } from "../shell/Icon";
import { nextSort, type Sort, sortRows } from "./table-sort";
import { WidgetMeta } from "./WidgetMeta";

/**
 * A live table. Header click sorts (a view choice, never saved). A click on a cell edits it, and a person's
 * edit goes out as ops, the same way an agent's does, so both land in the table's history.
 * `limit` cuts the rows for the chat card; "Show all" expands it in place.
 */
export function TableWidget({
  table,
  apply,
  limit = Number.POSITIVE_INFINITY,
}: {
  table: Table;
  apply: (ops: WidgetOp[]) => Promise<string | undefined>;
  limit?: number;
}) {
  const [sort, setSort] = useState<Sort>();
  const [editing, setEditing] = useState<{ row: string; column: string }>();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string>();

  const sortColumn = table.columns.find((column) => column.id === sort?.column);
  const rows = sortRows(table.rows, sortColumn, sort?.dir);
  const shown = expanded ? rows : rows.slice(0, limit);

  async function send(ops: WidgetOp[]) {
    setError(await apply(ops));
  }

  function commit(row: string, column: Column, text: string, before: Cell | undefined) {
    setEditing(undefined);
    if (text === String(before ?? "")) return;
    void send([{ op: "set_cell", row, column: column.id, value: text }]);
  }

  return (
    <div className="widget widget-table">
      <header className="widget-head">
        <span className="channel-dot" aria-hidden="true" />
        <span className="widget-title">{table.title}</span>
        <WidgetMeta widget={table} />
      </header>

      <div className="widget-scroll">
        <table>
          <thead>
            <tr>
              {table.columns.map((column) => (
                <th
                  key={column.id}
                  data-type={column.type}
                  aria-sort={
                    sort?.column === column.id ? (sort.dir === "asc" ? "ascending" : "descending") : "none"
                  }
                >
                  <button type="button" onClick={() => setSort(nextSort(sort, column.id))}>
                    {column.label}
                    {sort?.column === column.id ? (
                      <span className="widget-caret" data-dir={sort.dir}>
                        <Icon name="chevronDown" size={12} />
                      </span>
                    ) : null}
                  </button>
                </th>
              ))}
              <th className="widget-end" />
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id}>
                {table.columns.map((column) => {
                  const value = row.cells[column.id] ?? null;
                  const isEditing = editing?.row === row.id && editing.column === column.id;
                  return (
                    <td key={column.id} data-type={column.type}>
                      {column.type === "check" ? (
                        <input
                          type="checkbox"
                          aria-label={`${column.label}, ${row.id}`}
                          checked={value === true}
                          onChange={(event) =>
                            void send([
                              { op: "set_cell", row: row.id, column: column.id, value: event.target.checked },
                            ])
                          }
                        />
                      ) : isEditing ? (
                        <CellEditor
                          label={`${column.label}, ${row.id}`}
                          column={column}
                          value={value}
                          onCommit={(text) => commit(row.id, column, text, value)}
                          onCancel={() => setEditing(undefined)}
                        />
                      ) : (
                        <button
                          type="button"
                          className="widget-cell"
                          onClick={() => setEditing({ row: row.id, column: column.id })}
                        >
                          {value === null ? "" : String(value)}
                        </button>
                      )}
                    </td>
                  );
                })}
                <td className="widget-end">
                  <button
                    type="button"
                    className="widget-icon widget-remove"
                    aria-label="Remove row"
                    onClick={() => void send([{ op: "remove_rows", rows: [row.id] }])}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <footer className="widget-foot">
        <button
          type="button"
          className="widget-add"
          onClick={() => void send([{ op: "add_rows", rows: [{}] }])}
        >
          <Icon name="plus" size={12} />
          Add row
        </button>
        {rows.length > limit ? (
          <button type="button" className="widget-more" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show fewer" : `Show all ${rows.length} rows`}
          </button>
        ) : null}
        {error ? <span className="widget-error">{error}</span> : null}
      </footer>
    </div>
  );
}

/** Edits one cell. A text cell is a box that grows with its words (Shift+Enter breaks a line); a number is a single line. */
function CellEditor({
  label,
  column,
  value,
  onCommit,
  onCancel,
}: {
  label: string;
  column: Column;
  value: Cell | undefined;
  onCommit: (text: string) => void;
  onCancel: () => void;
}) {
  const shared = {
    className: "widget-input",
    defaultValue: value === null || value === undefined ? "" : String(value),
    "aria-label": label,
    onBlur: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => onCommit(event.target.value),
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.blur();
    }
    if (event.key === "Escape") onCancel();
  };
  return column.type === "number" ? (
    // biome-ignore lint/a11y/noAutofocus: the cell was just clicked to be edited
    <input {...shared} type="number" step="any" autoFocus onKeyDown={onKeyDown} />
  ) : (
    // biome-ignore lint/a11y/noAutofocus: the cell was just clicked to be edited
    <textarea {...shared} rows={1} autoFocus onKeyDown={onKeyDown} />
  );
}
