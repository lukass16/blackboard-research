/** A unified diff (git's output) parsed into files, hunks and numbered lines for display. */
export type DiffLine = { kind: "add" | "del" | "ctx"; text: string; oldNo?: number; newNo?: number };
export type DiffHunk = { header: string; lines: DiffLine[] };
export type FileDiff = { path: string; added: number; removed: number; binary: boolean; hunks: DiffHunk[] };

export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | undefined;
  let hunk: DiffHunk | undefined;
  let oldNo = 0;
  let newNo = 0;

  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      // `diff --git a/x b/x`: the path is refined by the `+++`/`---` lines below.
      file = {
        path: line.slice(line.lastIndexOf(" b/") + 3),
        added: 0,
        removed: 0,
        binary: false,
        hunks: [],
      };
      files.push(file);
      hunk = undefined;
    } else if (!file) {
    } else if (line.startsWith("@@")) {
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
      const [, from, to] = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line) ?? [];
      oldNo = Number(from);
      newNo = Number(to);
    } else if (!hunk) {
      // File header lines before the first hunk.
      if (line.startsWith("+++ b/")) file.path = line.slice(6).replace(/\t.*$/, "");
      else if (line.startsWith("Binary files")) file.binary = true;
    } else if (line.startsWith("+")) {
      hunk.lines.push({ kind: "add", text: line.slice(1), newNo: newNo++ });
      file.added++;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ kind: "del", text: line.slice(1), oldNo: oldNo++ });
      file.removed++;
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ kind: "ctx", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
    // "\ No newline at end of file" and anything else is dropped.
  }
  return files;
}
