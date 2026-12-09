import { access, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { ARTEFACTS_DIR } from "../artefacts/format.js";
import { applyOps, asWidget, checkId, createWidget, slugify, type Widget } from "./model.js";
import { renderSnapshot } from "./snapshot.js";

/**
 * The chat's widgets: one JSON file each in `.lilac/widgets/`, hidden and kept per machine like the chat log.
 * The core is the only writer, and writes to one widget run one after another, so two edits at once (an
 * agent's and a person's) both land. `onChange` hears every written widget, so the app can redraw its cards.
 */
export function openWidgets(project: { root: string }, onChange: (widget: Widget) => void = () => {}) {
  const dir = path.join(project.root, ".lilac", "widgets");
  const queues = new Map<string, Promise<unknown>>();

  const fileOf = (id: string) => path.join(dir, `${checkId(id)}.json`);

  async function read(id: string): Promise<Widget> {
    const text = await readFile(fileOf(id), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      throw new Error(`No widget "${id}". list_widgets shows the ones that exist.`);
    });
    const widget = asWidget(JSON.parse(text.trim() || "null"));
    if (!widget) throw new Error(`The file for widget "${id}" has no readable widget data.`);
    return widget;
  }

  // The file is replaced whole, so a reader never sees half a write.
  async function write(widget: Widget) {
    await mkdir(dir, { recursive: true });
    const file = fileOf(widget.id);
    await writeFile(`${file}.tmp`, `${JSON.stringify(widget, null, 2)}\n`);
    await rename(`${file}.tmp`, file);
    onChange(widget);
  }

  const queued = <T>(id: string, work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(id) ?? Promise.resolve()).then(work, work);
    queues.set(
      id,
      run.catch(() => {}),
    );
    return run;
  };

  /** Every widget, newest change first. A file that is not a readable widget is skipped. */
  async function list(): Promise<Widget[]> {
    const names = await readdir(dir).catch(() => [] as string[]);
    const found = await Promise.all(
      names
        .filter((name) => name.endsWith(".json"))
        .map((name) => read(name.slice(0, -".json".length)).catch(() => undefined)),
    );
    return found
      .filter((widget): widget is Widget => !!widget)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  return {
    read,

    list,

    /**
     * Make a widget, or return the one that already has this id (`created` is false), so asking for the
     * same widget twice shows one. With no id, the title's slug is used, and a taken slug gets a number.
     */
    async create(by: string, kind: string, title: string, data: unknown, id?: string) {
      let free = id;
      if (!free) {
        const taken = new Set((await list()).map((widget) => widget.id));
        const base = slugify(title) || kind;
        free = base;
        for (let number = 2; taken.has(free); number++) free = `${base}-${number}`;
      }
      const chosen = free;
      return queued(chosen, async () => {
        const existing = await read(chosen).catch(() => undefined);
        if (existing && existing.kind !== kind)
          throw new Error(`Widget "${chosen}" already exists as a ${existing.kind}. Pick another id.`);
        if (existing) return { widget: existing, created: false };
        const widget = createWidget(kind, { id: chosen, title, by, at: new Date().toISOString() }, data);
        await write(widget);
        return { widget, created: true };
      });
    },

    /** Apply ops as `by`: an agent's name, or `you` for the person at the keyboard. */
    apply(id: string, ops: unknown, by: string) {
      return queued(id, async () => {
        const widget = applyOps(await read(id), ops, by, new Date().toISOString());
        await write(widget);
        return widget;
      });
    },

    /**
     * A person's Save: copy the widget as it is now into an artefact, and note the copy on the widget. Saving
     * again overwrites the same file, so it is an update. A new save never replaces a file that is not its own.
     */
    save(id: string) {
      return queued(id, async () => {
        const widget = await read(id);
        let file = widget.saved?.path;
        if (!file) {
          const exists = (name: string) =>
            access(path.join(project.root, name)).then(
              () => true,
              () => false,
            );
          file = path.join(ARTEFACTS_DIR, `${widget.id}.html`);
          for (let number = 2; await exists(file); number++)
            file = path.join(ARTEFACTS_DIR, `${widget.id}-${number}.html`);
        }
        await mkdir(path.join(project.root, ARTEFACTS_DIR), { recursive: true });
        await writeFile(path.join(project.root, file), renderSnapshot(widget));
        const saved = { ...widget, saved: { path: file, rev: widget.rev } };
        await write(saved);
        return saved;
      });
    },
  };
}

export type Widgets = ReturnType<typeof openWidgets>;
