import type { MemoryFile, MemoryScope, MemoryVersion } from "@lilac/core/protocol";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { shortAgo } from "../workspace/chat";

/** The four tiles. Memory and notepad are one file each; topics and threads are folders of them. */
export type TileId = "memory" | "notepad" | "topics" | "threads";

const TILES: { id: TileId; label: string; scope: MemoryScope }[] = [
  { id: "memory", label: "Memory", scope: "memory" },
  { id: "notepad", label: "Notepad", scope: "notepad" },
  { id: "topics", label: "Topics", scope: "topic" },
  { id: "threads", label: "Threads", scope: "thread" },
];

/** About four characters a token, the same estimate the context donut uses. */
const tokens = (chars: number) => Math.ceil(chars / 4);
const compact = (count: number) =>
  count >= 1000 ? `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(count);

/** What one tile shows: a big number, what it counts, and how full its fullest file is (0 to 1). */
export type TileSummary = { id: TileId; label: string; big: string; unit: string; fill: number };

export function summarizeMemory(files: readonly MemoryFile[]): TileSummary[] {
  return TILES.map(({ id, label, scope }) => {
    const own = files.filter((file) => file.scope === scope);
    const fill = Math.max(0, ...own.map((file) => file.size / file.limit));
    if (id === "topics" || id === "threads")
      return { id, label, big: String(own.length), unit: own.length === 1 ? "file" : "files", fill };
    const size = own[0]?.size ?? 0;
    return {
      id,
      label,
      big: compact(tokens(size)),
      unit: `of ${compact(tokens(own[0]?.limit ?? 0))} tokens`,
      fill,
    };
  });
}

/** A meter near its limit turns amber: the next save would be refused. */
const NEAR_FULL = 0.8;

export function MemoryTiles({
  files,
  selected,
  onSelect,
}: {
  files: readonly MemoryFile[];
  selected?: TileId;
  onSelect: (id: TileId) => void;
}) {
  return (
    <div className="mem-tiles">
      {summarizeMemory(files).map((tile) => (
        <button
          key={tile.id}
          type="button"
          className="mem-tile"
          aria-pressed={selected === tile.id}
          onClick={() => onSelect(tile.id)}
        >
          <span className="mem-tile-label">{tile.label}</span>
          <span className="mem-tile-big">{tile.big}</span>
          <span className="ctx-meta">{tile.unit}</span>
          <span className="mem-meter" role="img" aria-label={`${Math.round(tile.fill * 100)}% full`}>
            <span
              className="mem-meter-fill"
              data-near-full={tile.fill >= NEAR_FULL}
              style={{ width: `${Math.min(tile.fill, 1) * 100}%` }}
            />
          </span>
        </button>
      ))}
    </div>
  );
}

/** One agent's four memory tiles with a reader and editor under them. */
export function MemoryPanel({ core, agent }: { core: Core; agent: string }) {
  const [files, setFiles] = useState<MemoryFile[]>([]);
  const [tile, setTile] = useState<TileId>();
  const [name, setName] = useState<string>();

  const load = useCallback(() => core.call("memory/files", { agent }).then(setFiles), [core, agent]);
  useEffect(() => void load().catch(() => {}), [load]);

  const scope = TILES.find((item) => item.id === tile)?.scope;
  const inTile = files.filter((file) => file.scope === scope);
  // A tile of one file opens it; a folder opens the chosen file, or the first.
  const open = inTile.find((file) => file.name === name) ?? inTile[0];

  return (
    <section className="mem-panel" aria-label="Memory">
      <MemoryTiles
        files={files}
        selected={tile}
        onSelect={(id) => {
          setTile(tile === id ? undefined : id);
          setName(undefined);
        }}
      />
      {tile && scope ? (
        <div className="mem-open">
          {scope === "topic" || scope === "thread" ? (
            <div className="mem-chips">
              {inTile.map((file) => (
                <button
                  key={file.name}
                  type="button"
                  className="mem-chip"
                  aria-pressed={file.name === open?.name}
                  onClick={() => setName(file.name)}
                >
                  {file.name}
                </button>
              ))}
              {inTile.length === 0 ? (
                <span className="ctx-meta">
                  {scope === "topic" ? "No topics yet." : "No thread notes yet."}
                </span>
              ) : null}
            </div>
          ) : null}
          {open ? (
            <MemoryFileView
              key={`${open.scope}:${open.name ?? ""}`}
              core={core}
              agent={agent}
              file={open}
              onSaved={load}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** One file: its text to read, an Edit that saves a person's version, and the older versions to restore. */
function MemoryFileView({
  core,
  agent,
  file,
  onSaved,
}: {
  core: Core;
  agent: string;
  file: MemoryFile;
  onSaved: () => Promise<void>;
}) {
  const target = { agent, scope: file.scope, name: file.name };
  const [text, setText] = useState<string>();
  const [versions, setVersions] = useState<MemoryVersion[]>([]);
  const [draft, setDraft] = useState<string>();
  const [showVersions, setShowVersions] = useState(false);
  const [error, setError] = useState<string>();

  const read = useCallback(
    () =>
      core
        .call("memory/read", { agent, scope: file.scope, name: file.name })
        .then((result) => {
          setText(result.text);
          setVersions(result.versions);
        })
        .catch((reason: Error) => setError(reason.message)),
    [core, agent, file.scope, file.name],
  );
  useEffect(() => void read(), [read]);

  // Save and restore both replace the file, so the list, the sizes and the versions all refresh.
  const change = (run: () => Promise<unknown>) => {
    setError(undefined);
    void run()
      .then(() => {
        setDraft(undefined);
        return Promise.all([read(), onSaved()]);
      })
      .catch((reason: Error) => setError(reason.message));
  };

  const limit = file.limit;
  return (
    <div className="mem-file">
      {draft === undefined ? (
        <>
          <p className="mem-text">{text?.trim() || "Empty."}</p>
          <div className="mem-actions">
            <button type="button" className="mem-action" onClick={() => setDraft(text ?? "")}>
              Edit
            </button>
            {versions.length > 0 ? (
              <button
                type="button"
                className="mem-action"
                aria-expanded={showVersions}
                onClick={() => setShowVersions(!showVersions)}
              >
                Older versions ({versions.length})
              </button>
            ) : null}
            <span className="ctx-meta">
              {file.saved
                ? `Saved ${shortAgo(file.saved) === "now" ? "just now" : `${shortAgo(file.saved)} ago`}`
                : "Not saved yet"}
            </span>
          </div>
          {showVersions ? (
            <ul className="mem-versions">
              {versions.map((version) => (
                <li key={version.id}>
                  <span>{new Date(version.at).toLocaleString()}</span>
                  <button
                    type="button"
                    className="mem-action"
                    onClick={() =>
                      change(() => core.call("memory/restore", { ...target, version: version.id }))
                    }
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <>
          <textarea
            className="mem-editor"
            aria-label={`Edit ${file.name ?? file.scope}`}
            value={draft}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="mem-actions">
            <button
              type="button"
              className="mem-action primary"
              disabled={draft.trim().length + 1 > limit}
              onClick={() => change(() => core.call("memory/write", { ...target, text: draft }))}
            >
              Save
            </button>
            <button type="button" className="mem-action" onClick={() => setDraft(undefined)}>
              Cancel
            </button>
            <span className="ctx-meta" data-over={draft.trim().length + 1 > limit}>
              {draft.trim().length} of {limit} characters
            </span>
          </div>
        </>
      )}
      {error ? <p className="ctx-meta">{error}</p> : null}
    </div>
  );
}
