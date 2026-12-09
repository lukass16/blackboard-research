import type { AccessInfo, AccessScope } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

const SCOPES: { value: AccessScope; label: string }[] = [
  { value: "project", label: "Project" },
  { value: "folders", label: "Folders" },
  { value: "machine", label: "Computer" },
];

const NOTE: Record<AccessScope, string> = {
  project: "Agents read this project. Nothing else is granted.",
  folders:
    "Agents may read these folders without a card. A write there still asks, unless the level is full.",
  machine:
    "Agents may read this computer without a card, except SSH, AWS, and GPG keys. A write still asks, unless the level is full.",
};

/**
 * The open project is always available. Extra folders, or the whole computer, are a separate grant.
 * A change starts the next session, because each harness reads the list at launch.
 */
export function AccessControl({
  project,
  scope,
  dirs,
  error,
  onScope,
  onAdd,
  onRemove,
  onPick,
}: {
  project: string;
  scope: AccessScope;
  dirs: string[];
  error?: string;
  onScope: (scope: AccessScope) => void;
  onAdd: (dir: string) => void;
  onRemove: (dir: string) => void;
  /** Desktop folder dialog. Absent in a browser, where the path field is the way to add one. */
  onPick?: () => void;
}) {
  return (
    <>
      <div className="settings-field" id="access">
        <span>Access</span>
        <div className="segmented">
          {SCOPES.map((item) => (
            <button
              key={item.value}
              type="button"
              className={scope === item.value ? "active" : ""}
              onClick={() => onScope(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-note">{NOTE[scope]} A change applies on the next session.</p>
      <ul className="settings-list">
        <li className="settings-item">
          <span>
            Project
            <br />
            <code>{project || "This project"}</code>
          </span>
        </li>
        {scope === "folders"
          ? dirs.map((dir) => (
              <li key={dir} className="settings-item">
                <code>{dir}</code>
                <button
                  type="button"
                  className="settings-action"
                  aria-label={`Remove ${dir}`}
                  onClick={() => onRemove(dir)}
                >
                  Remove
                </button>
              </li>
            ))
          : null}
      </ul>
      {scope === "folders" ? (
        <form
          className="settings-row"
          onSubmit={(event) => {
            event.preventDefault();
            const field = event.currentTarget.elements.namedItem("dir");
            const dir = field instanceof HTMLInputElement ? field.value.trim() : "";
            if (!dir) return;
            onAdd(dir);
            event.currentTarget.reset();
          }}
        >
          <input className="settings-input" name="dir" placeholder="Folder path" aria-label="Folder path" />
          <button type="submit" className="settings-action">
            Add
          </button>
          {onPick ? (
            <button type="button" className="settings-action" onClick={onPick}>
              Choose
            </button>
          ) : null}
        </form>
      ) : null}
      {error ? <p className="settings-hint">{error}</p> : null}
    </>
  );
}

/** Settings block for `[access]`. The project row is the open folder and cannot be removed. */
export function AccessSection({ core }: { core?: Core }) {
  const [info, setInfo] = useState<AccessInfo>({ scope: "project", dirs: [], project: "" });
  const [error, setError] = useState<string>();

  useEffect(() => {
    void core?.call("access/read").then(setInfo);
  }, [core]);

  const save = (patch: { scope?: AccessScope; dirs?: string[] }) => {
    setError(undefined);
    void core
      ?.call("access/set", patch)
      .then(setInfo)
      .catch((reason: Error) => setError(reason.message));
  };

  return (
    <AccessControl
      project={info.project}
      scope={info.scope}
      dirs={info.dirs}
      error={error}
      onScope={(scope) => save({ scope })}
      onAdd={(dir) => save({ dirs: [...info.dirs, dir] })}
      onRemove={(dir) => save({ dirs: info.dirs.filter((item) => item !== dir) })}
      onPick={
        typeof window !== "undefined" && window.lilac?.pickFolder
          ? () => {
              void window.lilac?.pickFolder?.().then((picked) => {
                if (picked?.path) save({ dirs: [...info.dirs, picked.path] });
              });
            }
          : undefined
      }
    />
  );
}
