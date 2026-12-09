import { escapeHtml } from "./html.js";
import type { Base, Kind, WidgetOp } from "./model.js";

/** A table: columns that say what a cell holds, and rows of cells keyed by column id. */

export type Cell = string | number | boolean | null;
export type Column = { id: string; label: string; type: "text" | "number" | "check" };
export type Row = { id: string; cells: Record<string, Cell> };
export type Table = Base & { kind: "table"; columns: Column[]; rows: Row[] };

export const MAX_ROWS = 500;
export const MAX_COLUMNS = 20;
/** A text cell may hold a few sentences, not a document. */
export const MAX_TEXT = 2000;
const COLUMN_TYPES = ["text", "number", "check"] as const;

const object = (value: unknown, what: string) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
};

const text = (value: unknown, what: string) => {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${what} must be a non-empty string.`);
  return value.trim();
};

/** `Model name` becomes `model-name`. */
const idOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "column";

function makeColumn(value: unknown, taken: string[]): Column {
  const given = object(value, "A column");
  const label = text(given.label, "A column `label`");
  const type = given.type ?? "text";
  if (!COLUMN_TYPES.includes(type as Column["type"]))
    throw new Error(`Column type is one of ${COLUMN_TYPES.join(", ")}, not ${JSON.stringify(type)}.`);
  const id = typeof given.id === "string" && given.id ? given.id : idOf(label);
  if (taken.includes(id)) throw new Error(`Column id "${id}" is used twice.`);
  return { id, label, type: type as Column["type"] };
}

/** A value in the shape its column holds. A number may arrive as text ("0.9"), a check as true or false. */
function toCell(column: Column, value: unknown): Cell {
  if (value === null || value === undefined || value === "") return null;
  if (column.type === "number") {
    const number = typeof value === "string" ? Number(value) : value;
    if (typeof number !== "number" || !Number.isFinite(number))
      throw new Error(`Column "${column.id}" holds numbers; ${JSON.stringify(value)} is not one.`);
    return number;
  }
  if (column.type === "check") {
    if (typeof value !== "boolean") throw new Error(`Column "${column.id}" holds true or false.`);
    return value;
  }
  if (typeof value === "object") throw new Error(`Column "${column.id}" holds text.`);
  const text = String(value);
  if (text.length > MAX_TEXT)
    throw new Error(`A text cell holds at most ${MAX_TEXT} characters; "${column.id}" got ${text.length}.`);
  return text;
}

function makeRows(table: Pick<Table, "columns" | "rows">, given: unknown): Row[] {
  if (!Array.isArray(given) || given.length === 0) throw new Error("`rows` is a list with at least one row.");
  if (table.rows.length + given.length > MAX_ROWS) throw new Error(`A table holds at most ${MAX_ROWS} rows.`);
  let next = Math.max(0, ...table.rows.map((row) => Number(row.id.slice(1)) || 0)) + 1;
  return given.map((value) => {
    const source = object(value, "A row");
    const unknown = Object.keys(source).filter((key) => !table.columns.some((column) => column.id === key));
    if (unknown.length)
      throw new Error(
        `Unknown column ${unknown.join(", ")}. Columns: ${table.columns.map((c) => c.id).join(", ")}.`,
      );
    const cells = Object.fromEntries(
      table.columns.map((column) => [column.id, toCell(column, source[column.id])]),
    );
    return { id: `r${next++}`, cells };
  });
}

const columnOf = (table: Table, id: unknown) => {
  const column = table.columns.find((each) => each.id === id);
  if (!column)
    throw new Error(`No column "${String(id)}". Columns: ${table.columns.map((c) => c.id).join(", ")}.`);
  return column;
};

const rowOf = (table: Table, id: unknown) => {
  const row = table.rows.find((each) => each.id === id);
  if (!row)
    throw new Error(`No row "${String(id)}". Rows: ${table.rows.map((r) => r.id).join(", ") || "none"}.`);
  return row;
};

/** How a row reads in the history: its first text cell, else its id. */
function rowName(table: Table, row: Row) {
  const first = table.columns.find((column) => column.type === "text" && row.cells[column.id]);
  return first ? `"${row.cells[first.id]}"` : row.id;
}

const show = (cell: Cell | undefined) => (cell === null || cell === undefined ? "empty" : String(cell));

export const tableKind: Kind<Table> = {
  create(data) {
    const given = object(data ?? {}, "`data`");
    if (!Array.isArray(given.columns) || given.columns.length === 0)
      throw new Error("A table needs `data.columns`: a list of { label, type? }.");
    if (given.columns.length > MAX_COLUMNS) throw new Error(`A table holds at most ${MAX_COLUMNS} columns.`);
    const columns: Column[] = [];
    for (const value of given.columns)
      columns.push(
        makeColumn(
          value,
          columns.map((column) => column.id),
        ),
      );
    return { columns, rows: given.rows === undefined ? [] : makeRows({ columns, rows: [] }, given.rows) };
  },

  apply(table, op: WidgetOp) {
    switch (op.op) {
      case "add_rows": {
        const added = makeRows(table, op.rows);
        return {
          widget: { ...table, rows: [...table.rows, ...added] },
          log: `Added ${added.length} ${added.length === 1 ? "row" : "rows"}`,
        };
      }
      case "set_cell": {
        const row = rowOf(table, op.row);
        const column = columnOf(table, op.column);
        const value = toCell(column, op.value);
        const before = row.cells[column.id];
        return {
          widget: {
            ...table,
            rows: table.rows.map((each) =>
              each === row ? { ...each, cells: { ...each.cells, [column.id]: value } } : each,
            ),
          },
          log: `${column.label} of ${rowName(table, row)}: ${show(before)} to ${show(value)}`,
        };
      }
      case "remove_rows": {
        if (!Array.isArray(op.rows) || op.rows.length === 0) throw new Error("`rows` is a list of row ids.");
        const gone = op.rows.map((id) => rowOf(table, id));
        return {
          widget: { ...table, rows: table.rows.filter((row) => !gone.includes(row)) },
          log: `Removed ${gone.map((row) => rowName(table, row)).join(", ")}`,
        };
      }
      case "add_column": {
        if (table.columns.length >= MAX_COLUMNS)
          throw new Error(`A table holds at most ${MAX_COLUMNS} columns.`);
        const column = makeColumn(
          op.column,
          table.columns.map((each) => each.id),
        );
        return {
          widget: {
            ...table,
            columns: [...table.columns, column],
            rows: table.rows.map((row) => ({ ...row, cells: { ...row.cells, [column.id]: null } })),
          },
          log: `Added column ${column.label}`,
        };
      }
      default:
        throw new Error(
          `Unknown table op "${op.op}". Ops: title, add_rows, set_cell, remove_rows, add_column.`,
        );
    }
  },

  html(table) {
    const head = table.columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("");
    const body = table.rows
      .map(
        (row) =>
          `<tr>${table.columns.map((column) => `<td>${escapeHtml(String(row.cells[column.id] ?? ""))}</td>`).join("")}</tr>`,
      )
      .join("\n");
    return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
  },

  describe(table) {
    const header = ["id", ...table.columns.map((column) => `${column.id} (${column.type})`)].join(" | ");
    const rows = table.rows.map((row) =>
      [row.id, ...table.columns.map((column) => show(row.cells[column.id]))].join(" | "),
    );
    return [`table ${table.id}, "${table.title}", ${table.rows.length} rows`, header, ...rows].join("\n");
  },

  valid: (value) => Array.isArray(value.columns) && Array.isArray(value.rows),
};
