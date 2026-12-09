// Which folders of the file explorer the user has expanded, per project. Pure apart from the two
// localStorage calls, so the rules are unit-tested without a DOM. Nothing is expanded by default.

const key = (projectId: string) => `lilac.fileTree.${projectId}`;

/** Folder paths from a saved value. Anything that is not a list of strings is a project with none open. */
export function parseExpanded(raw: string | null): Set<string> {
  try {
    const saved: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((item) => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

export function loadExpanded(projectId: string | undefined): Set<string> {
  if (!projectId) return new Set();
  try {
    return parseExpanded(localStorage.getItem(key(projectId)));
  } catch {
    return new Set();
  }
}

export function saveExpanded(projectId: string | undefined, expanded: ReadonlySet<string>) {
  if (!projectId) return;
  try {
    localStorage.setItem(key(projectId), JSON.stringify([...expanded].sort()));
  } catch {
    // Storage full or blocked: the tree still works, it just starts collapsed next time.
  }
}

/** Folders on the way to a file: `a/b/c.md` → `a`, `a/b`. */
export function ancestorFolders(file: string): string[] {
  const parts = file.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** The user's own open folders (saved) and the ones a revealed file opened (this view only). */
export type OpenFolders = { expanded: ReadonlySet<string>; revealed: ReadonlySet<string> };

export const isFolderOpen = ({ expanded, revealed }: OpenFolders, path: string) =>
  expanded.has(path) || revealed.has(path);

/** Paths the explorer has selected, and the row a shift-click ranges from. */
export type TreePick = { paths: string[]; anchor: string };

/**
 * Click, Cmd/Ctrl-click, or Shift-click on one visible row.
 * A plain click replaces the selection. Toggle adds or removes that row. Range takes the visible span.
 */
export function pickTreeRow(
  pick: TreePick | undefined,
  path: string,
  visible: readonly string[],
  mods: { toggle: boolean; range: boolean },
): TreePick {
  if (mods.range) {
    const anchor = pick?.anchor ?? path;
    const start = visible.indexOf(anchor);
    const end = visible.indexOf(path);
    if (start < 0 || end < 0) return { paths: [path], anchor };
    const [from, to] = start <= end ? [start, end] : [end, start];
    return { paths: visible.slice(from, to + 1), anchor };
  }
  if (mods.toggle) {
    const paths = new Set(pick?.paths ?? []);
    if (paths.has(path)) paths.delete(path);
    else paths.add(path);
    return { paths: [...paths], anchor: path };
  }
  return { paths: [path], anchor: path };
}

/** Custom drag type for explorer rows. OS file drags stay the browser's `Files` type. */
export const TREE_DRAG_MIME = "application/x-lilac-tree";

/** One dragged row. `path` is absolute when the project root is known. `folder` is not a file ref. */
export type TreeDragItem = { path: string; folder: boolean };

/** Project root plus a tree path. The core resolves an absolute path, not one relative to its cwd. */
export function absoluteProjectPath(root: string, relative: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = base.includes("\\") ? "\\" : "/";
  return `${base}${sep}${relative.split("/").join(sep)}`;
}

/** The row under the pointer, or the whole selection when that row is already in it. */
export function encodeTreeDrag(
  row: { path: string; folder: boolean },
  selected: readonly { path: string; folder: boolean }[],
  root?: string,
): TreeDragItem[] {
  const group = selected.some((item) => item.path === row.path) ? selected : [row];
  return group.map((item) => ({
    path: root ? absoluteProjectPath(root, item.path) : item.path,
    folder: item.folder,
  }));
}

/** Drop payload → rows. Junk, or a row with no folder flag, adds nothing. */
export function parseTreeDrag(raw: string): TreeDragItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: TreeDragItem[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const record = item as { path?: unknown; folder?: unknown };
    if (typeof record.path !== "string" || record.path.length === 0 || record.path.includes("\0")) continue;
    if (typeof record.folder !== "boolean") continue;
    items.push({ path: record.path, folder: record.folder });
  }
  return items;
}

/** Open a closed folder, or close an open one. Closing a revealed folder closes it for good. */
export function toggleFolder(open: OpenFolders, path: string): OpenFolders {
  const expanded = new Set(open.expanded);
  const revealed = new Set(open.revealed);
  if (isFolderOpen(open, path)) {
    expanded.delete(path);
    revealed.delete(path);
  } else expanded.add(path);
  return { expanded, revealed };
}
