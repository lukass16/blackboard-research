import type { Skill } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { SkillCreateForm, SkillImportForm } from "./skill-library";

/**
 * The skills library. Project skills live in the lab. App skills live with Lilac and are
 * available in every project. Assigning one to an agent happens on that agent's profile.
 */
export function SkillsSection({ core, initial }: { core?: Core; initial?: Skill[] }) {
  const [skills, setSkills] = useState<Skill[]>(initial ?? []);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const [confirm, setConfirm] = useState<string>();

  useEffect(() => {
    if (!core) return;
    void core
      .call("skills/list")
      .then(setSkills)
      .catch((reason: Error) => setError(reason.message));
  }, [core]);

  const refresh = (listed: Skill[]) => {
    setSkills(listed);
    setError(undefined);
    setConfirm(undefined);
  };

  const run = (task: Promise<Skill[]>) => {
    setError(undefined);
    void task.then(refresh).catch((reason: Error) => setError(reason.message));
  };

  const show = (skill: Skill) => {
    const ref = `${skill.scope}/${skill.name}`;
    if (open === ref) {
      setOpen(undefined);
      setPreview(undefined);
      return;
    }
    setOpen(ref);
    setPreview(undefined);
    if (!core) return;
    void core
      .call("skills/read", { name: skill.name, scope: skill.scope })
      .then((read) => setPreview(read.error ? read.error : read.markdown))
      .catch((reason: Error) => setError(reason.message));
  };

  if (!core && !initial) return <p className="settings-note">Open a project to see skills.</p>;

  return (
    <>
      <p className="settings-note">
        A skill is a folder with a SKILL.md. Project skills are saved in this lab. App skills are saved with
        the app and show up in every project. Pick skills for an agent in Edit agent. Until you do, that agent
        keeps only the shared rules.
      </p>
      <ul className="settings-list">
        {skills.map((skill) => {
          const ref = `${skill.scope}/${skill.name}`;
          return (
            <li key={ref} className="skill-row">
              <div>
                <button type="button" className="skill-open" onClick={() => show(skill)}>
                  <span className="skill-scope">{skill.scope}</span>
                  {skill.name}
                </button>
                <p>{skill.error ? `invalid: ${skill.error}` : skill.description}</p>
                {open === ref && preview ? <pre className="skill-preview">{preview}</pre> : null}
              </div>
              <div className="mcp-actions">
                <button
                  type="button"
                  className="settings-action"
                  onClick={() => {
                    if (!core) return;
                    const to = skill.scope === "project" ? "app" : "project";
                    run(core.call("skills/copy", { name: skill.name, from: skill.scope, to }));
                  }}
                >
                  {skill.scope === "project" ? "Save to app" : "Save to project"}
                </button>
                {confirm === ref ? (
                  <>
                    <button
                      type="button"
                      className="settings-action"
                      onClick={() => {
                        if (!core) return;
                        run(core.call("skills/remove", { name: skill.name, scope: skill.scope }));
                      }}
                    >
                      Confirm delete
                    </button>
                    <button type="button" className="settings-action" onClick={() => setConfirm(undefined)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button type="button" className="settings-action" onClick={() => setConfirm(ref)}>
                    Delete
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {skills.length === 0 ? <p className="settings-hint">No skills yet.</p> : null}
      <details className="profile-disclosure">
        <summary>New skill</summary>
        <SkillCreateForm
          onError={setError}
          onSubmit={async (draft) => {
            if (!core) return;
            refresh(await core.call("skills/create", draft));
          }}
        />
      </details>
      <SkillImportForm
        onError={setError}
        pathForFile={typeof window === "undefined" ? undefined : window.lilac?.pathForFile}
        onSubmit={async (path, scope) => {
          if (!core) return;
          refresh(await core.call("skills/import", { path, scope }));
        }}
      />
      {error ? <p className="settings-hint">{error}</p> : null}
    </>
  );
}
