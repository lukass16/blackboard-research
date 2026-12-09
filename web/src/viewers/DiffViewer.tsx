import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { Empty } from "../shell/Empty";
import { PaneControls } from "../shell/pane-slot";
import { type FileDiff, parseDiff } from "./diff";

/** A file's diff longer than this is cut, so one generated file cannot freeze the pane. */
const MAX_LINES_PER_FILE = 1000;

type Commit = { hash: string; subject: string; date: string };

/**
 * Read-only git diff: the working tree against HEAD, or any recent commit, in unified form with
 * added and removed lines tinted. `path` narrows it to one file.
 */
export function DiffViewer({ core, path }: { core?: Core; path?: string }) {
  const [commits, setCommits] = useState<Commit[]>([]);
  // Empty means the working tree; otherwise a commit hash.
  const [commit, setCommit] = useState("");
  const [files, setFiles] = useState<FileDiff[]>();
  const [error, setError] = useState<string>();

  const load = useCallback(() => {
    if (!core) return;
    core.call("changes/log").then(setCommits);
    core.call("changes/read", { commit: commit || undefined, path }).then(
      ({ diff }) => {
        setFiles(parseDiff(diff));
        setError(undefined);
      },
      (reason: unknown) => setError(String(reason)),
    );
  }, [core, commit, path]);

  useEffect(load, [load]);

  const added = files?.reduce((sum, file) => sum + file.added, 0) ?? 0;
  const removed = files?.reduce((sum, file) => sum + file.removed, 0) ?? 0;

  return (
    <div className="diff-viewer">
      <PaneControls>
        <select value={commit} onChange={(event) => setCommit(event.target.value)} aria-label="Compare">
          <option value="">Working tree</option>
          {commits.map((entry) => (
            <option key={entry.hash} value={entry.hash}>
              {entry.hash.slice(0, 7)} {entry.subject}
            </option>
          ))}
        </select>
        {files ? (
          <span>
            {files.length} file{files.length === 1 ? "" : "s"} ·{" "}
            <span className="diff-add-text">+{added}</span> <span className="diff-del-text">−{removed}</span>
          </span>
        ) : null}
        <button type="button" onClick={load}>
          Refresh
        </button>
      </PaneControls>
      <div className="diff-files">
        {error ? <p className="document-empty">{error}</p> : null}
        {files?.length === 0 ? (
          <Empty icon="diff" title="No changes" hint="Edits to the project show up here." />
        ) : null}
        {files?.map((file) => (
          <FileSection key={file.path} file={file} />
        ))}
      </div>
    </div>
  );
}

function FileSection({ file }: { file: FileDiff }) {
  let budget = MAX_LINES_PER_FILE;
  const total = file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  return (
    <section className="diff-file" data-quote-source={file.path}>
      <h3>
        <span className="diff-path">{file.path}</span>
        <span className="diff-add-text">+{file.added}</span>
        <span className="diff-del-text">−{file.removed}</span>
      </h3>
      {file.binary ? <p className="diff-note">Binary or large file, not shown.</p> : null}
      {file.hunks.map((hunk) => {
        const lines = hunk.lines.slice(0, Math.max(budget, 0));
        budget -= lines.length;
        return (
          <div key={hunk.header} className="diff-hunk">
            <div className="diff-hunk-header">{hunk.header}</div>
            {lines.map((line) => (
              <div key={`${line.oldNo}-${line.newNo}`} className={`diff-line ${line.kind}`}>
                <span className="diff-no">{line.oldNo ?? ""}</span>
                <span className="diff-no">{line.newNo ?? ""}</span>
                <span className="diff-sign">
                  {line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}
                </span>
                <span className="diff-text">{line.text}</span>
              </div>
            ))}
          </div>
        );
      })}
      {total > MAX_LINES_PER_FILE ? (
        <p className="diff-note">{total - MAX_LINES_PER_FILE} more lines not shown.</p>
      ) : null}
    </section>
  );
}
