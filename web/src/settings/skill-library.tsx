import type { Skill, SkillScope } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

/** `project/<name>` or `app/<name>`, the ref a profile stores. */
export function skillRef(skill: { scope: SkillScope; name: string }) {
  return `${skill.scope}/${skill.name}`;
}

/** Name and description, case-insensitive. An empty query keeps the whole library. */
export function matchingSkills(skills: readonly Skill[], query: string): Skill[] {
  const text = query.trim().toLowerCase();
  if (!text) return [...skills];
  return skills.filter(
    (skill) => skill.name.toLowerCase().includes(text) || skill.description.toLowerCase().includes(text),
  );
}

export function ScopePicker({
  value,
  onChange,
}: {
  value: SkillScope;
  onChange: (scope: SkillScope) => void;
}) {
  return (
    <div className="settings-field">
      <span>Library</span>
      <div className="segmented">
        {(["project", "app"] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={value === item ? "active" : ""}
            onClick={() => onChange(item)}
          >
            {item === "project" ? "Project" : "App"}
          </button>
        ))}
      </div>
    </div>
  );
}

type Draft = { name: string; description: string; body: string; scope: SkillScope };

/** The create form Settings and the agent picker share. */
export function SkillCreateForm({
  onSubmit,
  onError,
}: {
  onSubmit: (draft: Draft) => Promise<void> | void;
  onError?: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [scope, setScope] = useState<SkillScope>("project");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <label className="settings-field stacked">
        <span>Name</span>
        <input
          className="settings-input"
          aria-label="Skill name"
          value={name}
          spellCheck={false}
          placeholder="lab-notes"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="settings-field stacked">
        <span>Description</span>
        <input
          className="settings-input"
          aria-label="Skill description"
          value={description}
          placeholder="When the agent should use this."
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className="settings-field stacked">
        <span>Body</span>
        <textarea
          className="settings-input skill-body"
          aria-label="Skill body"
          value={body}
          rows={5}
          placeholder="The procedure."
          onChange={(event) => setBody(event.target.value)}
        />
      </label>
      <ScopePicker value={scope} onChange={setScope} />
      <button
        type="button"
        className="settings-action"
        disabled={busy || !name.trim() || !description.trim()}
        onClick={() => {
          setBusy(true);
          void Promise.resolve(onSubmit({ name: name.trim(), description: description.trim(), body, scope }))
            .then(() => {
              setName("");
              setDescription("");
              setBody("");
            })
            .catch((reason: Error) => onError?.(reason.message))
            .finally(() => setBusy(false));
        }}
      >
        Create
      </button>
    </>
  );
}

/**
 * The import form Settings and the agent picker share. The path field always works. "Choose file" needs
 * `pathForFile` (the desktop shell's way to name a picked file), so a browser, which cannot, hides it.
 */
export function SkillImportForm({
  onSubmit,
  onError,
  pathForFile,
}: {
  onSubmit: (path: string, scope: SkillScope) => Promise<void> | void;
  onError?: (message: string) => void;
  pathForFile?: (file: File) => string | undefined;
}) {
  const [path, setPath] = useState("");
  const [scope, setScope] = useState<SkillScope>("project");
  return (
    <div className="settings-field stacked">
      <span>Add from a file or folder</span>
      <input
        className="settings-input"
        aria-label="Skill path"
        value={path}
        spellCheck={false}
        placeholder="Path to a SKILL.md or a skill folder"
        onChange={(event) => setPath(event.target.value)}
      />
      {pathForFile ? (
        <label className="settings-action skill-file-label">
          Choose file
          <input
            className="skill-file"
            type="file"
            aria-label="Skill file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              const picked = file && pathForFile(file);
              if (picked) setPath(picked);
              else if (file) onError?.("Type the path of that file or its folder.");
            }}
          />
        </label>
      ) : null}
      <ScopePicker value={scope} onChange={setScope} />
      <button
        type="button"
        className="settings-action"
        disabled={!path.trim()}
        onClick={() => {
          void Promise.resolve(onSubmit(path.trim(), scope))
            .then(() => setPath(""))
            .catch((reason: Error) => onError?.(reason.message));
        }}
      >
        Add
      </button>
    </div>
  );
}

/**
 * Pick a skill for one agent. The list is the same library Settings shows.
 * Clicking a row adds it and shows its text. Create and import use the Settings forms.
 */
export function SkillPicker({
  core,
  skills,
  selected,
  onAdd,
  onLibrary,
}: {
  core?: Core;
  skills: readonly Skill[];
  selected: readonly string[];
  onAdd: (ref: string) => void;
  onLibrary?: (skills: Skill[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const [mode, setMode] = useState<"list" | "create" | "import">("list");
  const [error, setError] = useState<string>();
  const shown = matchingSkills(skills, query);
  const groups = (["project", "app"] as const)
    .map((scope) => ({
      scope,
      label: scope === "project" ? "Project" : "App",
      items: shown.filter((skill) => skill.scope === scope),
    }))
    .filter((group) => group.items.length > 0);

  useEffect(() => {
    if (!active || !core) return;
    const slash = active.indexOf("/");
    const scope = active.slice(0, slash) as SkillScope;
    const name = active.slice(slash + 1);
    if (scope !== "project" && scope !== "app") return;
    let live = true;
    void core
      .call("skills/read", { scope, name })
      .then((read) => {
        if (live) setPreview(read.error ?? read.markdown);
      })
      .catch((reason: Error) => {
        if (live) setError(reason.message);
      });
    return () => {
      live = false;
    };
  }, [active, core]);

  const takeNew = (before: readonly Skill[], listed: Skill[]) => {
    onLibrary?.(listed);
    const known = new Set(before.map(skillRef));
    const added = listed.filter((skill) => !known.has(skillRef(skill)) && !skill.error);
    if (added.length === 1) {
      const ref = skillRef(added[0]);
      onAdd(ref);
      setActive(ref);
    }
    setMode("list");
    setError(undefined);
  };

  return (
    <div className="skill-picker" role="dialog" aria-label="Add skill">
      <input
        className="settings-input"
        aria-label="Search skills"
        value={query}
        placeholder="Search skills"
        onChange={(event) => setQuery(event.target.value)}
      />
      {groups.length === 0 ? <p className="settings-hint">No matching skills.</p> : null}
      {groups.map((group) => (
        <div key={group.scope}>
          <p className="skill-picker-scope">{group.label}</p>
          {group.items.map((skill) => {
            const ref = skillRef(skill);
            const added = selected.includes(ref);
            return (
              <button
                key={ref}
                type="button"
                className="skill-picker-item"
                aria-current={active === ref ? "true" : undefined}
                disabled={Boolean(skill.error)}
                onClick={() => {
                  setActive(ref);
                  if (!skill.error) onAdd(ref);
                  if (!core) setPreview(skill.error ? skill.error : skill.description);
                }}
              >
                <span>
                  {skill.name}
                  {added ? <span className="skill-picker-added"> Added</span> : null}
                </span>
                <p>{skill.error ? `invalid: ${skill.error}` : skill.description}</p>
              </button>
            );
          })}
        </div>
      ))}
      {active && preview ? <pre className="skill-picker-preview">{preview}</pre> : null}
      <div className="skill-picker-tools">
        <button
          type="button"
          className="settings-link"
          onClick={() => setMode(mode === "create" ? "list" : "create")}
        >
          Create new skill
        </button>
        <button
          type="button"
          className="settings-link"
          onClick={() => setMode(mode === "import" ? "list" : "import")}
        >
          Import
        </button>
      </div>
      {mode === "create" ? (
        <SkillCreateForm
          onError={setError}
          onSubmit={async (draft) => {
            if (!core) return;
            takeNew(skills, await core.call("skills/create", draft));
          }}
        />
      ) : null}
      {mode === "import" ? (
        <SkillImportForm
          onError={setError}
          onSubmit={async (path, scope) => {
            if (!core) return;
            takeNew(skills, await core.call("skills/import", { path, scope }));
          }}
        />
      ) : null}
      {error ? <p className="settings-hint">{error}</p> : null}
    </div>
  );
}
