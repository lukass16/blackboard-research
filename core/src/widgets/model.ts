import { type Progress, progressKind } from "./progress.js";
import { type Table, tableKind } from "./table.js";

export { progressStatus, type Stage, type StageState } from "./progress.js";
export type { Cell, Column, Row, Table } from "./table.js";
export type { Progress };

/**
 * A widget is a small typed live thing an agent makes: it shows in the chat or as an artefact, and it is the
 * same instance in both. This file is pure (no Node), so the core and the app share one definition.
 */

/** One entry of a widget's history: who changed what, and when. Newest last. */
export type LogEntry = { at: string; by: string; text: string };

/** What every widget has. `id` is a short slug and is the widget's identity. */
export type Base = {
  v: 1;
  id: string;
  title: string;
  /** Counts every applied change, so a view can tell a newer copy from an older one. */
  rev: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  log: LogEntry[];
  /** The artefact a person saved from this widget, and the `rev` it copied. Older than `rev` means the widget has moved on. */
  saved?: { path: string; rev: number };
};

/** Every kind of widget. Add a kind: one type here, one entry in `WIDGET_KINDS`, one component, one skill. */
export type Widget = Table | Progress;
export type WidgetKind = Widget["kind"];

/** One edit, as an agent or a person sends it: `{ op: "set_cell", ... }`. Checked when applied. */
export type WidgetOp = { op: string } & Record<string, unknown>;

/** What a kind knows how to do. */
export type Kind<W extends Widget> = {
  /** The body of a new widget from the `data` an agent gave. Throws what is wrong in one sentence. */
  create(data: unknown): Omit<W, keyof Base | "kind">;
  /** A plain static body for the saved artefact, so the file reads without Lilac. */
  html(widget: W): string;
  /** One op applied. Returns the changed widget and a line for its history. Throws on a bad op. */
  apply(widget: W, op: WidgetOp): { widget: W; log: string };
  /** The widget as text for an agent, with the ids its ops need. */
  describe(widget: W): string;
  /** True when the kind's own fields are all there, for a file that someone edited by hand. */
  valid(value: Record<string, unknown>): boolean;
};

export const WIDGET_KINDS: { [K in WidgetKind]: Kind<Extract<Widget, { kind: K }>> } = {
  table: tableKind,
  progress: progressKind,
};

export const WIDGET_KIND_NAMES = Object.keys(WIDGET_KINDS) as WidgetKind[];

/** The history keeps this many entries, so a long-lived widget stays small. */
const LOG_LIMIT = 200;

export const WIDGET_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const WIDGET_ID_MAX = 48;
export const WIDGET_TITLE_MAX = 80;

/** A title as an id: lowercase words joined by hyphens. */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, WIDGET_ID_MAX)
    .replace(/-+$/, "");
}

export function checkId(id: string): string {
  if (!WIDGET_ID.test(id) || id.length > WIDGET_ID_MAX)
    throw new Error(
      `A widget id is lowercase words joined by hyphens, at most ${WIDGET_ID_MAX} characters (like sweep-results).`,
    );
  return id;
}

export function checkTitle(title: unknown): string {
  if (typeof title !== "string" || !title.trim()) throw new Error("A widget needs a title.");
  if (title.trim().length > WIDGET_TITLE_MAX)
    throw new Error(`A widget title is at most ${WIDGET_TITLE_MAX} characters.`);
  return title.trim();
}

/** A new widget of `kind`, made by `by`. */
export function createWidget(
  kind: string,
  head: { id: string; title: string; by: string; at: string },
  data: unknown,
): Widget {
  if (!(kind in WIDGET_KINDS))
    throw new Error(`Unknown widget kind "${kind}". Kinds: ${WIDGET_KIND_NAMES.join(", ")}.`);
  const spec = WIDGET_KINDS[kind as WidgetKind];
  return {
    v: 1,
    kind,
    id: checkId(head.id),
    title: checkTitle(head.title),
    rev: 1,
    createdBy: head.by,
    createdAt: head.at,
    updatedBy: head.by,
    updatedAt: head.at,
    log: [{ at: head.at, by: head.by, text: "Created" }],
    ...spec.create(data),
  } as Widget;
}

/**
 * Apply ops in order, all or nothing: the first bad op throws and the widget stays as it was. The result
 * is one new revision, with one history entry per op.
 */
export function applyOps<W extends Widget>(widget: W, ops: unknown, by: string, at: string): W {
  if (!Array.isArray(ops) || ops.length === 0) throw new Error("Send `ops`: a list with at least one op.");
  let next: Widget = widget;
  const log: LogEntry[] = [];
  for (const raw of ops) {
    if (!raw || typeof raw !== "object" || typeof (raw as WidgetOp).op !== "string")
      throw new Error('Each op is an object with an `op` name, like { "op": "set_cell", ... }.');
    const op = raw as WidgetOp;
    if (op.op === "title") {
      next = { ...next, title: checkTitle(op.title) };
      log.push({ at, by, text: `Renamed to ${next.title}` });
      continue;
    }
    // One cast: TypeScript cannot tie the kind of `next` to its entry in the table.
    const done = WIDGET_KINDS[next.kind].apply(next as never, op) as { widget: Widget; log: string };
    next = done.widget;
    log.push({ at, by, text: done.log });
  }
  // An op never changes a widget's kind, so the result is the kind it came in as.
  return {
    ...next,
    rev: widget.rev + 1,
    updatedBy: by,
    updatedAt: at,
    log: [...widget.log, ...log].slice(-LOG_LIMIT),
  } as W;
}

/** A widget read back from a file or the wire, or `undefined` when it is not one. */
export function asWidget(value: unknown): Widget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const widget = value as Record<string, unknown>;
  if (widget.v !== 1 || typeof widget.kind !== "string" || !(widget.kind in WIDGET_KINDS)) return undefined;
  const ok =
    typeof widget.id === "string" &&
    WIDGET_ID.test(widget.id) &&
    typeof widget.title === "string" &&
    typeof widget.rev === "number" &&
    Array.isArray(widget.log);
  return ok && WIDGET_KINDS[widget.kind as WidgetKind].valid(widget) ? (widget as Widget) : undefined;
}
