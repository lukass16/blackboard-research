import type { IgnoredEntry } from "@lilac/core/protocol";
import { useCallback, useEffect, useRef, useState } from "react";

/** A loaded child. `ignored: false` keeps it at full strength in the tree. */
type ShownEntry = IgnoredEntry & { ignored: false };
const plain = (children: IgnoredEntry[]) =>
  children.map((child): ShownEntry => ({ ...child, ignored: false }));

/**
 * Children of folders the file list leaves empty (a nested repo, a directory symlink). They are read from
 * the core (`files/ignored` with a dir) only when the folder is opened (`load`). Gitignored files stay hidden.
 */
export function useFolderChildren(
  list: ((dir?: string) => Promise<IgnoredEntry[]>) | undefined,
  files: string[],
) {
  const [entries, setEntries] = useState<ShownEntry[]>([]);
  // Folders whose children were asked for; asked for again when the file list changes.
  const opened = useRef(new Set<string>());

  // Re-read when the file list changes (a new output may have appeared).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `files` is the refresh trigger, not read inside
  useEffect(() => {
    if (!list) {
      opened.current.clear();
      setEntries([]);
      return;
    }
    let stale = false;
    Promise.all([...opened.current].map(async (dir) => plain(await list(dir))))
      .then((lists) => !stale && setEntries(lists.flat()))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [list, files]);

  const load = useCallback(
    (dir: string) => {
      if (!list || opened.current.has(dir)) return;
      opened.current.add(dir);
      list(dir)
        .then((children) => setEntries((current) => [...current, ...plain(children)]))
        .catch(() => opened.current.delete(dir));
    },
    [list],
  );

  return { entries, load };
}
