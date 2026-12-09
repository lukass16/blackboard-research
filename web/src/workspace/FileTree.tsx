import type { IgnoredEntry } from "@lilac/core/protocol";
import { type CSSProperties, type DragEvent, type MouseEvent, useEffect, useMemo, useState } from "react";
import { ContextMenu, type MenuPoint } from "../shell/ContextMenu";
import { viewerKind } from "../viewers/viewer-kind";
import { FileIcon } from "./FileIcon";
import { fileKind } from "./file-kind";
import {
  ancestorFolders,
  encodeTreeDrag,
  isFolderOpen,
  loadExpanded,
  type OpenFolders,
  pickTreeRow,
  saveExpanded,
  TREE_DRAG_MIME,
  type TreePick,
  toggleFolder,
} from "./file-tree-state";
import { useFolderChildren } from "./use-folder-children";

/**
 * One node in the project explorer. A file has no children; a folder's path is the directory.
 * `ignored` marks what git ignores (shown dimmed). `folder` marks an ignored folder whose children are
 * not loaded yet: it has no `children` but is still a folder.
 */
export type TreeNode = {
  name: string;
  path: string;
  children: TreeNode[];
  ignored?: true;
  folder?: true;
  symlink?: true;
};

const isFolder = (node: TreeNode) => node.children.length > 0 || node.folder === true;

/** Rows on screen, top to bottom. Shift-click ranges over this, and a closed folder hides its children. */
export function visibleTreePaths(nodes: readonly TreeNode[], isOpen: (path: string) => boolean): string[] {
  const paths: string[] = [];
  const walk = (list: readonly TreeNode[]) => {
    for (const node of list) {
      paths.push(node.path);
      if (isFolder(node) && isOpen(node.path)) walk(node.children);
    }
  };
  walk(nodes);
  return paths;
}

/** Which paths are folders, so a multi-drag can label each row without another walk at drop time. */
function folderFlags(nodes: readonly TreeNode[]): Map<string, boolean> {
  const flags = new Map<string, boolean>();
  const walk = (list: readonly TreeNode[]) => {
    for (const node of list) {
      flags.set(node.path, isFolder(node));
      walk(node.children);
    }
  };
  walk(nodes);
  return flags;
}

/** An ignored row, or a child loaded under a folder. `ignored: false` keeps a plain child at full strength. */
type TreeEntry = IgnoredEntry & { ignored?: boolean };

/**
 * Slash-separated project paths → a folder tree. Folders sort ahead of files. `ignored` entries (git's
 * hidden files and folders) join the same tree, flagged, so an ignored `outputs/` sits among the rest.
 * A path ending in `/` is a directory with nothing listed under it yet (a nested repo). `symlinks` are
 * links: a path that is not also a file is a directory symlink, shown as a folder.
 */
export function fileTree(
  paths: string[],
  ignored: TreeEntry[] = [],
  symlinks: readonly string[] = [],
): TreeNode[] {
  const roots: TreeNode[] = [];
  // By path, so a folder with thousands of entries is not searched linearly for each one.
  const byPath = new Map<string, TreeNode>();
  const files = new Set(paths.filter((file) => !file.endsWith("/")));

  const place = (filePath: string, onLeaf: (node: TreeNode) => void) => {
    const directory = filePath.endsWith("/");
    const parts = filePath.split("/").filter((part) => part.length > 0);
    let nodes = roots;
    let acc = "";
    for (const [index, name] of parts.entries()) {
      acc = acc ? `${acc}/${name}` : name;
      const leaf = index === parts.length - 1;
      let node = byPath.get(acc);
      if (!node) {
        node = { name, path: acc, children: [] };
        byPath.set(acc, node);
        nodes.push(node);
      }
      if (leaf) {
        onLeaf(node);
        if (directory) node.folder = true;
      } else nodes = node.children;
    }
  };

  for (const filePath of paths) place(filePath, () => {});
  for (const entry of ignored) {
    place(entry.path, (node) => {
      // Only the entry itself is ignored. Folders on the way are ordinary folders that hold it.
      // `ignored: false` is a plain child of a folder git is not ignoring.
      if (entry.ignored !== false) node.ignored = true;
      if (entry.dir) node.folder = true;
      if (entry.symlink) node.symlink = true;
    });
  }
  for (const link of symlinks) {
    place(link, (node) => {
      node.symlink = true;
      if (!files.has(link)) node.folder = true;
    });
  }
  return sortTree(roots);
}

/** A small arrow after the name. The row title already says it is a symlink. */
function SymlinkMark() {
  return (
    <svg className="tree-link" width="9" height="9" viewBox="0 0 8 8" aria-hidden="true">
      <path
        d="M1.5 6.5 6 2M3.2 2H6v2.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function sortTree(nodes: TreeNode[]): TreeNode[] {
  return nodes
    .map((node) => ({ ...node, children: sortTree(node.children) }))
    .sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.name.localeCompare(b.name));
}

/** What the tree needs to know about open folders. One object, so rows do not each take three props. */
type Folders = {
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
  /** An empty folder was opened: fetch its children. */
  load: (path: string) => void;
};

/** Select and drag, shared by every row. A modifier click selects without opening or toggling. */
type RowGestures = {
  selected: (path: string) => boolean;
  pick: (path: string, mods: { toggle: boolean; range: boolean }) => void;
  dragStart: (path: string, folder: boolean, event: DragEvent) => void;
  /** Right click on a file row. */
  menu: (path: string, event: MouseEvent) => void;
};

function rowClass(flags: {
  active?: boolean;
  ignored?: boolean;
  folder?: boolean;
  selected?: boolean;
}): string {
  const names = ["row"];
  if (flags.folder) names.push("folder");
  // The open file and an ignored row are one look each. Selection stacks on top.
  if (flags.active) names.push("active");
  else if (flags.ignored) names.push("ignored");
  if (flags.selected) names.push("selected");
  return names.join(" ");
}

/** A file the user opened from elsewhere (a chat link). A new object each time, so the same file reveals again. */
export type Reveal = { path: string };

/**
 * Explorer for the open project, the sidebar's main element. Every file opens in the workspace.
 * Every folder starts collapsed and only an open folder renders its children. The user's own
 * expansion is saved per project (`projectId`). A file opened from elsewhere (`reveal`) opens the
 * folders on its way, and so does a search (`query`), for as long as it lasts; neither is saved.
 * Gitignored files stay hidden. A folder the list leaves empty reads its children only when opened.
 */
export function FileTree({
  projectId,
  files,
  active,
  reveal,
  query = "",
  listIgnored,
  symlinks = [],
  onOpen,
  onOpenInNewWindow,
}: {
  /** Keys the saved expansion. Unset (a preview) keeps it for this view only. */
  projectId?: string;
  files: string[];
  active?: string;
  reveal?: Reveal;
  /** The sidebar search text. Filters loaded children too, and opens the folders that hold matches. */
  query?: string;
  /** Reads one folder's children from the core (`files/ignored` with a dir), for folders the list leaves empty. */
  listIgnored?: (dir?: string) => Promise<IgnoredEntry[]>;
  /** Symlink paths from `files/list`. A path that is not also a file is a directory symlink. */
  symlinks?: readonly string[];
  onOpen: (path: string) => void;
  /** Offered on a PDF's right click: "Open in new window" (its own viewer pane, not a tab). */
  onOpenInNewWindow?: (path: string) => void;
}) {
  // Built once per file list, not on every render (the sidebar re-renders as agents work).
  const children = useFolderChildren(listIgnored, files);
  const needle = query.toLowerCase();
  const searching = needle !== "";
  const childrenShown = useMemo(
    () =>
      searching
        ? children.entries.filter((entry) => entry.path.toLowerCase().includes(needle))
        : children.entries,
    [children.entries, searching, needle],
  );
  const links = useMemo(
    () => (searching ? symlinks.filter((path) => path.toLowerCase().includes(needle)) : symlinks),
    [symlinks, searching, needle],
  );
  const roots = useMemo(() => fileTree(files, childrenShown, links), [files, childrenShown, links]);
  const foldersByPath = useMemo(() => folderFlags(roots), [roots]);
  const [open, setOpen] = useState<OpenFolders>(() => ({
    expanded: loadExpanded(projectId),
    revealed: new Set<string>(),
  }));
  // Adjusted while rendering, which React allows, so the revealed path is open in the same paint.
  const [seen, setSeen] = useState<Reveal>();
  // Multi-select for a drag into the composer. A plain click still opens the file or toggles the folder.
  const [pick, setPick] = useState<TreePick>();
  const [menu, setMenu] = useState<{ path: string; at: MenuPoint }>();
  if (reveal !== seen) {
    setSeen(reveal);
    if (reveal) setOpen({ ...open, revealed: new Set([...open.revealed, ...ancestorFolders(reveal.path)]) });
  }

  const folders: Folders = {
    isOpen: (path) => searching || isFolderOpen(open, path),
    toggle: (path) => {
      if (searching) return;
      const next = toggleFolder(open, path);
      setOpen(next);
      saveExpanded(projectId, next.expanded);
    },
    load: children.load,
  };
  const visible = visibleTreePaths(roots, folders.isOpen);
  const selectedRows = () => {
    const rows: { path: string; folder: boolean }[] = [];
    for (const path of pick?.paths ?? []) {
      if (foldersByPath.has(path)) rows.push({ path, folder: foldersByPath.get(path) === true });
    }
    return rows;
  };
  const gestures: RowGestures = {
    selected: (path) => pick?.paths.includes(path) ?? false,
    pick: (path, mods) => setPick((current) => pickTreeRow(current, path, visible, mods)),
    dragStart: (path, folder, event) => {
      const transfer = event.dataTransfer;
      if (!transfer) return;
      const payload = encodeTreeDrag({ path, folder }, selectedRows(), projectId);
      transfer.effectAllowed = "copy";
      transfer.setData(TREE_DRAG_MIME, JSON.stringify(payload));
    },
    menu: (path, event) => {
      // The viewer's files (PDFs and artefacts) can leave its tabs for a window of their own.
      if (!onOpenInNewWindow || !(viewerKind(path) === "pdf" || /\.html$/i.test(path))) return;
      event.preventDefault();
      setMenu({ path, at: { x: event.clientX, y: event.clientY } });
    },
  };

  return (
    <nav className="file-tree" aria-label="Project files">
      <TreeNodes
        className="tree-files"
        testId="file-tree-roots"
        nodes={roots}
        depth={0}
        folders={folders}
        active={active}
        onOpen={onOpen}
        gestures={gestures}
      />
      {menu && onOpenInNewWindow ? (
        <ContextMenu
          at={menu.at}
          items={[
            { label: "Open in new window", icon: "popout", onSelect: () => onOpenInNewWindow(menu.path) },
          ]}
          onClose={() => setMenu(undefined)}
        />
      ) : null}
    </nav>
  );
}

function TreeNodes({
  className,
  testId,
  nodes,
  depth,
  folders,
  active,
  onOpen,
  gestures,
}: {
  className?: string;
  testId?: string;
  nodes: TreeNode[];
  depth: number;
  folders: Folders;
  active?: string;
  onOpen: (path: string) => void;
  gestures: RowGestures;
}) {
  return (
    <ul className={className} data-testid={testId}>
      {nodes.map((node) => (
        <TreeRow
          key={node.path}
          node={node}
          depth={depth}
          folders={folders}
          active={active}
          onOpen={onOpen}
          gestures={gestures}
        />
      ))}
    </ul>
  );
}

function TreeRow({
  node,
  depth,
  folders,
  active,
  onOpen,
  gestures,
}: {
  node: TreeNode;
  depth: number;
  folders: Folders;
  active?: string;
  onOpen: (path: string) => void;
  gestures: RowGestures;
}) {
  const pad = { "--depth": depth } as CSSProperties;
  if (isFolder(node))
    return (
      <FolderRow
        node={node}
        depth={depth}
        pad={pad}
        folders={folders}
        active={active}
        onOpen={onOpen}
        gestures={gestures}
      />
    );
  return (
    <FileLeaf
      path={node.path}
      depth={depth}
      pad={pad}
      active={active}
      onOpen={onOpen}
      ignored={node.ignored}
      symlink={node.symlink}
      gestures={gestures}
    />
  );
}

function FileLeaf({
  path,
  depth,
  pad,
  active,
  onOpen,
  ignored,
  symlink,
  gestures,
}: {
  path: string;
  depth: number;
  pad?: CSSProperties;
  active?: string;
  onOpen: (path: string) => void;
  ignored?: boolean;
  symlink?: boolean;
  gestures: RowGestures;
}) {
  const name = path.split("/").pop() ?? path;
  const style = pad ?? ({ "--depth": depth } as CSSProperties);
  return (
    <li>
      <button
        type="button"
        draggable
        className={rowClass({
          active: path === active,
          ignored,
          selected: gestures.selected(path),
        })}
        style={style}
        title={symlink ? `${path} (symlink)` : path}
        data-symlink={symlink ? "true" : undefined}
        onClick={(event) => {
          const mods = { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey };
          gestures.pick(path, mods);
          // A multi-select click only changes the selection. The file stays closed.
          if (mods.toggle || mods.range) return;
          onOpen(path);
        }}
        onDragStart={(event) => gestures.dragStart(path, false, event)}
        onContextMenu={(event) => gestures.menu(path, event)}
      >
        <span className="twist" />
        <FileIcon kind={fileKind(name)} />
        <span className="tree-name">{name}</span>
        {symlink ? <SymlinkMark /> : null}
      </button>
    </li>
  );
}

function FolderRow({
  node,
  depth,
  pad,
  folders,
  active,
  onOpen,
  gestures,
}: {
  node: TreeNode;
  depth: number;
  pad: CSSProperties;
  folders: Folders;
  active?: string;
  onOpen: (path: string) => void;
  gestures: RowGestures;
}) {
  const open = folders.isOpen(node.path);
  // A nested repo or a directory symlink has no children until it is opened.
  const lazy = node.folder === true && node.children.length === 0;
  useEffect(() => {
    if (open && lazy) folders.load(node.path);
  }, [open, lazy, folders.load, node.path]);
  return (
    <li>
      <button
        type="button"
        draggable
        className={rowClass({
          folder: true,
          ignored: node.ignored,
          selected: gestures.selected(node.path),
        })}
        style={pad}
        aria-expanded={open}
        title={node.symlink ? `${node.path} (symlink)` : node.path}
        data-symlink={node.symlink ? "true" : undefined}
        onClick={(event) => {
          const mods = { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey };
          gestures.pick(node.path, mods);
          // A multi-select click only changes the selection. The folder stays as it was.
          if (mods.toggle || mods.range) return;
          folders.toggle(node.path);
        }}
        onDragStart={(event) => gestures.dragStart(node.path, true, event)}
      >
        <span className={open ? "twist open" : "twist"}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path
              d="M3.5 2 6.5 5l-3 3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <FileIcon kind={fileKind(node.name, true, open)} />
        <span className="tree-name">{node.name}</span>
        {node.symlink ? <SymlinkMark /> : null}
      </button>
      {open ? (
        <TreeNodes
          nodes={node.children}
          depth={depth + 1}
          folders={folders}
          active={active}
          onOpen={onOpen}
          gestures={gestures}
        />
      ) : null}
    </li>
  );
}
