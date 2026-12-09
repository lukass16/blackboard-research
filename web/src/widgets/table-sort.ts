import type { Cell, Column, Row } from "@lilac/core/widgets";

export type Sort = { column: string; dir: "asc" | "desc" };

/** Header click: ascending, then descending, then the table's own order. */
export function nextSort(current: Sort | undefined, column: string): Sort | undefined {
  if (current?.column !== column) return { column, dir: "asc" };
  return current.dir === "asc" ? { column, dir: "desc" } : undefined;
}

// Empty cells sink to the bottom either way, so a sort never hides the data under blanks.
function compare(a: Cell, b: Cell, column: Column) {
  if (column.type === "number") return (a as number) - (b as number);
  if (column.type === "check") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** The rows in view order. The sort is the viewer's own: it is never saved into the widget. */
export function sortRows(rows: Row[], column: Column | undefined, dir: Sort["dir"] = "asc"): Row[] {
  if (!column) return rows;
  const sign = dir === "asc" ? 1 : -1;
  return rows.toSorted((a, b) => {
    const [x, y] = [a.cells[column.id] ?? null, b.cells[column.id] ?? null];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return sign * compare(x, y, column);
  });
}
