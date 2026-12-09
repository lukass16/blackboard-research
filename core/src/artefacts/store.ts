import { open, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readMeta } from "@lilac/artefact-viewer";
import { type Project, resolveInProject } from "../project.js";
import type { ArtefactEntry } from "../protocol.js";
import {
  ARTEFACTS_DIR,
  isArtefactPath,
  isGraphArtefactPath,
  MAX_GRAPH_ARTEFACT_BYTES,
  VIEWS_DIR,
} from "./format.js";

// The metadata block sits in the head, so the list reads only the start of each file. A big view stays unread.
const HEAD_BYTES = 64 * 1024;
// The skill's size limit for one artefact.
const MAX_WRITE_BYTES = 2 * 1024 * 1024;

/** Lists and reads the project's artefacts, and reports every write to one, whoever made it. */
export function openArtefacts(project: Project) {
  const { root } = project;
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let onChange: (relative: string) => void = () => {};

  project.onPathChange((relative) => {
    if (!isArtefactPath(relative)) return;
    clearTimeout(pending.get(relative));
    // One burst of filesystem events per write; report once it has settled.
    pending.set(
      relative,
      setTimeout(() => {
        pending.delete(relative);
        onChange(relative);
      }, 40),
    );
  });

  async function describe(relative: string, file: string, html: string): Promise<ArtefactEntry> {
    const meta = readMeta(html, path.basename(relative, path.extname(relative)));
    const { mtimeMs } = await stat(file);
    return {
      path: relative,
      type: meta.type,
      title: meta.title,
      createdBy: meta.createdBy,
      createdAt: meta.createdAt,
      modifiedAt: mtimeMs,
      kept: relative.startsWith(`${ARTEFACTS_DIR}${path.sep}`),
    };
  }

  /** `.html` files under one folder. A symlink is skipped, so a listed artefact never points outside. */
  async function htmlFiles(dir: string) {
    const entries = await readdir(path.join(root, dir), { recursive: true, withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      },
    );
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
      .filter(isArtefactPath);
  }

  return {
    async list(): Promise<ArtefactEntry[]> {
      const found = [...(await htmlFiles(ARTEFACTS_DIR)), ...(await htmlFiles(VIEWS_DIR))];
      const entries = await Promise.all(
        found.map(async (relative) => {
          const file = path.join(root, relative);
          const handle = await open(file);
          try {
            const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
            return await describe(relative, file, buffer.subarray(0, bytesRead).toString("utf8"));
          } finally {
            await handle.close();
          }
        }),
      );
      return entries.sort((a, b) => b.modifiedAt - a.modifiedAt);
    },

    /** Any `.html` file in the project opens in the artefact viewer, not only the listed ones. */
    async read(name: string) {
      if (path.extname(name).toLowerCase() !== ".html") throw new Error(`Not an HTML file: ${name}`);
      const { file, relative } = await resolveInProject(root, name);
      const handle = await open(file);
      try {
        const html = await handle.readFile("utf8");
        return { html, entry: await describe(relative, file, html) };
      } finally {
        await handle.close();
      }
    },

    /**
     * Save an edit a person made in the viewer (an annotation). If the file changed since `base`, the disk
     * copy is returned unwritten, and the caller re-applies its edit to that.
     */
    async write(name: string, html: string, base: string) {
      if (path.extname(name).toLowerCase() !== ".html") throw new Error(`Not an HTML file: ${name}`);
      const { file, relative } = await resolveInProject(root, name);
      const graphRow = isGraphArtefactPath(relative);
      if (Buffer.byteLength(html) > (graphRow ? MAX_GRAPH_ARTEFACT_BYTES : MAX_WRITE_BYTES))
        throw new Error(`Artefact is over ${graphRow ? 50 : 2} MB`);
      const existing = await readFile(file, "utf8");
      if (existing !== base && existing !== html) return existing;
      if (existing !== html) await writeFile(file, html);
      return html;
    },

    /** Fires with the project-relative path after an artefact file is written or removed. */
    onChange(listener: (relative: string) => void) {
      onChange = listener;
    },

    close() {
      for (const timer of pending.values()) clearTimeout(timer);
    },
  };
}
