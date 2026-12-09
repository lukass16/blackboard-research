import type { RosterMember } from "@lilac/core/protocol";
import type { DragEvent, ReactNode, RefObject } from "react";
import { useRef, useState } from "react";
import { themeColor } from "../theme-color";
import { formatBytes } from "./chat";
import { FileIcon } from "./FileIcon";
import { fileKind } from "./file-kind";
import { TREE_DRAG_MIME, type TreeDragItem } from "./file-tree-state";
import { PasteChip } from "./paste-popover";

/**
 * A file waiting in the composer. `source` is the absolute path.
 * `bytes` is absent for a project-tree ref: the core stats the file when it stages the path.
 */
export type PendingFile = {
  id: string;
  name: string;
  bytes?: number;
  source?: string;
  blob?: File;
  warning?: string;
};

/**
 * Clipboard text that was too long for the input, or a highlight added with Ctrl+L.
 * `source` is the agent or file the highlight came from. A clipboard paste has none.
 */
export type PendingPaste = {
  id: string;
  text: string;
  lines: number;
  source?: string;
};

export function dragHasFiles(types: readonly string[]): boolean {
  return [...types].includes("Files");
}

/** What the composer can accept. A tree drag is the explorer. `files` is a Finder drop the column already takes. */
export function composerDropKind(types: ArrayLike<string> | undefined): "tree" | "files" | null {
  if (!types) return null;
  const list = Array.from(types);
  if (list.includes(TREE_DRAG_MIME)) return "tree";
  if (dragHasFiles(list)) return "files";
  return null;
}

/**
 * The error for adding a file of `size` bytes, or `undefined` when it fits. `uploaded` is what already waits
 * as bytes. With `shared`, `limit` covers all uploads together (they leave in one relay frame), else each file.
 */
export function attachmentLimitError(
  name: string,
  size: number,
  uploaded: number,
  limit: number,
  shared: boolean,
): string | undefined {
  if ((shared ? uploaded + size : size) <= limit) return undefined;
  const mebibytes = limit / 1024 / 1024;
  return `${name} is over the ${Number.isInteger(mebibytes) ? mebibytes : mebibytes.toFixed(1)}MB attachment limit`;
}

/** Same path, or the same picked blob, is one chip. */
export function pendingFileKey(file: PendingFile): string {
  if (file.source) return `path:${file.source}`;
  return `blob:${file.name}:${file.bytes ?? 0}:${file.blob?.lastModified ?? ""}`;
}

export function mergePendingFiles(
  current: readonly PendingFile[],
  incoming: readonly PendingFile[],
): PendingFile[] {
  const seen = new Set(current.map(pendingFileKey));
  const next = [...current];
  for (const file of incoming) {
    const key = pendingFileKey(file);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(file);
  }
  return next;
}

/**
 * One chip per file in a tree drop. Folders are not a ref the core can stage, so they are left out
 * with no error. The caller merges this into the chips it already has.
 */
export function pendingFilesFromTree(items: readonly TreeDragItem[]): PendingFile[] {
  const files: PendingFile[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.folder || seen.has(item.path)) continue;
    seen.add(item.path);
    const name = item.path.split(/[/\\]/).pop() || "file";
    files.push({ id: item.path, name, source: item.path });
  }
  return files;
}

/** Chips above the input. A paste chip opens its preview on click. A file chip names the path on hover. */
export function ComposerChips({
  files,
  pastes,
  onRemoveFile,
  onRemovePaste,
  openPasteId,
  members = [],
}: {
  files: PendingFile[];
  pastes: PendingPaste[];
  onRemoveFile: (id: string) => void;
  onRemovePaste: (id: string) => void;
  /** Set to show that paste. The composer leaves this unset and toggles on click. */
  openPasteId?: string;
  /** A quote from one of these agents shows its name in the agent's color. */
  members?: RosterMember[];
}) {
  const [openPasteLocal, setOpenPaste] = useState<string>();
  const openPaste = openPasteId ?? openPasteLocal;
  if (files.length === 0 && pastes.length === 0) return null;
  return (
    <div className="composer-files">
      {files.map((file) => (
        <span key={file.id} className="file-chip" title={file.source ? `${file.source}` : file.name}>
          <FileIcon kind={fileKind(file.name)} />
          <span className="file-chip-name">{file.name}</span>
          {file.bytes !== undefined ? (
            <span className="file-chip-size">{formatBytes(file.bytes)}</span>
          ) : null}
          {file.warning ? <span className="file-chip-warn">large</span> : null}
          <button
            type="button"
            className="file-chip-remove"
            aria-label={`Remove ${file.name}`}
            onClick={() => onRemoveFile(file.id)}
          >
            ×
          </button>
        </span>
      ))}
      {pastes.map((paste) => {
        const color = members.find((member) => member.name === paste.source)?.color;
        return (
          <PasteChip
            key={paste.id}
            paste={paste}
            sourceColor={color && themeColor(color)}
            open={openPaste === paste.id}
            onToggle={() => setOpenPaste((current) => (current === paste.id ? undefined : paste.id))}
            onClose={() => setOpenPaste((current) => (current === paste.id ? undefined : current))}
            onRemove={() => onRemovePaste(paste.id)}
          />
        );
      })}
    </div>
  );
}

/**
 * Drop target for the chat column, including the composer pill.
 * Files land in `attachFiles`, which the composer owns.
 */
export function ChatDrop({
  attachFiles,
  children,
  forceOver = false,
}: {
  attachFiles: RefObject<((files: File[]) => void) | null>;
  children: ReactNode;
  /** Dev preview (`?preview=1&drop=1`). Shows the overlay without a real drag. */
  forceOver?: boolean;
}) {
  const [over, setOver] = useState(forceOver);
  const depth = useRef(0);
  const onDragEnter = (event: DragEvent) => {
    if (!dragHasFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    depth.current += 1;
    setOver(true);
  };
  const onDragOver = (event: DragEvent) => {
    if (!dragHasFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = () => {
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  };
  const onDrop = (event: DragEvent) => {
    if (!dragHasFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    depth.current = 0;
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length > 0) attachFiles.current?.(files);
  };
  return (
    // The column is the drop target. It is not a control, so it keeps the section landmark.
    // biome-ignore lint/a11y/noStaticElementInteractions: file drop on the chat column
    <section
      className={over ? "chat-column dropping" : "chat-column"}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {over ? <div className="chat-drop">Drop files to attach</div> : null}
      {children}
    </section>
  );
}
