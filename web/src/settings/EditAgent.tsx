import {
  type AgentDraft,
  agentLimitNote,
  type Effort,
  type Harness,
  type HarnessCatalog,
  type RosterMember,
  type Skill,
  type SkillScope,
  unusedAgentColor,
} from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { GraphAssign } from "../graph/GraphAssign";
import { useOptionalPlanLogin } from "../plan-login";
import { Icon } from "../shell/Icon";
import { Tooltip } from "../shell/Tooltip";
import { themeColor } from "../theme-color";
import { ProfileSection } from "../workspace/ProfileSection";
import { agentStyle } from "../workspace/transcript-chrome";
import { AccountStatus } from "./AccountStatus";
import { AgentContext } from "./AgentContext";
import { AgentPlacement } from "./AgentPlacement";
import { accountForHarness } from "./accounts";
import { ColorPicker } from "./ColorPicker";

/**
 * Create or edit one agent: name, harness, model, effort, color, and an optional one-line role.
 * The same chrome as Settings. Readiness sits on the harness: installed, logged in, or a key.
 * An unusable combination stays on screen as a warning, and the button becomes Save anyway.
 * Traits and the profile text sit above color and save with the agent. A plain browser has no core, so they are skipped.
 * Six or more agents shows guidance. It does not stop a create. The coordinator cannot be removed.
 */
export function EditAgent({
  core,
  mode,
  member,
  members,
  catalog,
  onClose,
  onSave,
  onRemove,
  onLogin,
  onSetKey,
  onManageAccounts,
}: {
  core?: Core;
  mode: "edit" | "create";
  member?: RosterMember;
  members: RosterMember[];
  catalog: HarnessCatalog[];
  onClose: () => void;
  onSave: (draft: AgentDraft) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
  onLogin?: (harness: "claude" | "codex") => void;
  onSetKey?: (provider: string, key: string) => Promise<void> | void;
  /** Opens Settings → Accounts. Keys for every harness live there. */
  onManageAccounts?: () => void;
}) {
  const creating = mode === "create";
  const [name, setName] = useState(member?.name ?? "");
  const [role, setRole] = useState(member?.role ?? "");
  const [harness, setHarness] = useState<Harness>(member?.harness ?? catalog[0]?.harness ?? "claude-code");
  const [provider, setProvider] = useState(member?.provider ?? "");
  const [model, setModel] = useState(member?.model ?? "");
  const [effort, setEffort] = useState<Effort | "">(member?.effort ?? "");
  const [color, setColor] = useState(member?.color || unusedAgentColor(members.map((item) => item.color)));
  const [keyDraft, setKeyDraft] = useState("");
  const [keyError, setKeyError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  // An existing agent also has a Context view: what it was given, and Dream.
  const [view, setView] = useState<"config" | "context">("config");
  const showContext = view === "context" && !creating && Boolean(core) && Boolean(member);
  // What the file held when the modal opened. Save writes the profile only when it differs.
  // STE defaults on for the coordinator. The file stores the switch only when it differs from that.
  const steDefault = !creating && member?.coordinator === true;
  const [stored, setStored] = useState({
    traits: [] as string[],
    skills: [] as string[],
    graphs: [] as string[],
    body: "",
    ste: steDefault,
  });
  const [traits, setTraits] = useState<string[]>([]);
  const [profileBody, setProfileBody] = useState("");
  const [ste, setSte] = useState(steDefault);
  const [library, setLibrary] = useState<Skill[]>([]);
  const [graphs, setGraphs] = useState<string[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [skillText, setSkillText] = useState("");
  const entry = catalog.find((item) => item.harness === harness);
  const chosen = selectedModel(entry, provider, model);
  const readiness = entry?.readiness.find((item) => item.provider === (chosen?.provider || provider));
  const auth = useOptionalPlanLogin();
  // Same sign-in row as Settings. Hide it until the catalog or the probe has something to say.
  const accountKnown =
    Boolean(entry) || auth?.logins !== undefined || (harness === "opencode" && auth?.keys !== undefined);
  const account = accountKnown
    ? accountForHarness(harness, readiness, entry?.label, auth?.logins, auth?.keys)
    : undefined;
  const keyFixes = readiness?.fixes.filter((fix) => fix.kind === "key") ?? [];
  const blocked = !entry?.installed || readiness?.ok === false;
  const nameError = mentionError(name, members, member?.name ?? "");
  const efforts = chosen?.model.effort ? (entry?.efforts ?? []) : [];
  const limit = agentLimitNote(members.length);

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  useEffect(() => {
    if (!core || creating || !member) return;
    let live = true;
    void core
      .call("profiles/read", { agent: member.name })
      .then(({ traits: saved, body, skills: savedSkills, graphs: savedGraphs, ste: savedSte }) => {
        if (!live) return;
        const on = savedSte ?? member.coordinator === true;
        const skills = savedSkills ?? [];
        setStored({ traits: saved, body, skills, graphs: savedGraphs ?? [], ste: on });
        setGraphs(savedGraphs ?? []);
        setTraits(saved);
        setProfileBody(body);
        setSelectedSkills(skills);
        setSte(on);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [core, creating, member]);

  // The library is the same list Settings shows. A profile with no skills stays on shared rules.
  useEffect(() => {
    if (!core) return;
    let live = true;
    void core
      .call("skills/list")
      .then((listed) => {
        if (live && Array.isArray(listed)) setLibrary(listed);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [core]);

  // Composed preview uses the procedure, which is not on the list row.
  useEffect(() => {
    if (!core || selectedSkills.length === 0) {
      setSkillText("");
      return;
    }
    let live = true;
    void Promise.all(
      selectedSkills.map((ref) => {
        const slash = ref.indexOf("/");
        const scope = ref.slice(0, slash) as SkillScope;
        const name = ref.slice(slash + 1);
        if (scope !== "project" && scope !== "app") return Promise.resolve("");
        return core
          .call("skills/read", { scope, name })
          .then((skill) => skill.text)
          .catch(() => "");
      }),
    ).then((parts) => {
      if (live) setSkillText(parts.filter(Boolean).join("\n\n"));
    });
    return () => {
      live = false;
    };
  }, [core, selectedSkills]);

  // Create starts on the first model of the harness once the catalog arrives.
  useEffect(() => {
    if (!creating || model || catalog.length === 0) return;
    const row = catalog.find((item) => item.harness === harness) ?? catalog[0];
    const group = row?.groups[0];
    const first = group?.models[0];
    if (!row || !group || !first) return;
    setHarness(row.harness);
    setProvider(group.provider);
    setModel(first.id);
    setEffort(first.effort ? (row.efforts[0] ?? "") : "");
  }, [catalog, creating, harness, model]);

  const pickHarness = (next: Harness) => {
    const row = catalog.find((item) => item.harness === next);
    const first = row?.groups[0]?.models[0];
    const group = row?.groups[0];
    setHarness(next);
    setProvider(group?.provider ?? "");
    setModel(first?.id ?? "");
    setEffort(first?.effort ? (row?.efforts[0] ?? "") : "");
  };

  const save = () => {
    if (nameError) return;
    const trimmed = name.trim();
    // A role that was just the old name follows a rename. A written role stays as the prompt line.
    const followed = !creating && member && member.role === member.name && role.trim() === member.role;
    const nextRole = followed ? trimmed : role.trim() || trimmed;
    setSaveError(undefined);
    const saveAgent = () =>
      onSave({
        name: trimmed,
        role: nextRole,
        harness,
        ...(chosen ? { provider: chosen.provider, model: chosen.model.id } : {}),
        ...(effort && efforts.includes(effort) ? { effort } : {}),
        color,
      });
    const skillRefs = orderedSkillRefs(library, selectedSkills);
    const profileChanged =
      traits.join() !== stored.traits.join() ||
      profileBody !== stored.body ||
      skillRefs.join() !== stored.skills.join() ||
      graphs.join() !== stored.graphs.join() ||
      ste !== stored.ste;
    const saveProfile = async () => {
      if (!(core && profileChanged)) return;
      // Omit the flag when it matches the role default, so a cleared profile can leave no file.
      const roleDefault = member?.coordinator === true;
      await core.call("profiles/write", {
        agent: trimmed,
        traits,
        skills: skillRefs,
        graphs,
        body: profileBody,
        ...(ste === roleDefault ? {} : { ste }),
      });
    };
    // An existing name has its file already, so a bad profile fails before the agent changes.
    // A new or renamed agent has no roster row until the agent save lands.
    const sameAgent = !creating && trimmed === member?.name;
    void (sameAgent ? saveProfile().then(saveAgent) : Promise.resolve(saveAgent()).then(saveProfile)).catch(
      (reason: Error) => setSaveError(reason.message),
    );
  };

  const title = creating ? "New agent" : "Edit agent";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a dimmed backdrop; Escape is the keyboard path
    <div
      className="settings-backdrop"
      role="presentation"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className={`settings-window edit-agent${showContext ? " is-context" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="edit-bar">
          <h3>{title}</h3>
          {!creating && core && member ? (
            <div className="segmented" role="tablist" aria-label="Agent view">
              {(["config", "context"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={view === item}
                  className={view === item ? "active" : ""}
                  onClick={() => setView(item)}
                >
                  {item === "config" ? "Configuration" : "Context"}
                </button>
              ))}
            </div>
          ) : null}
          <Tooltip label="Close" place="end">
            <button type="button" className="settings-close" aria-label="Close" onClick={onClose}>
              <Icon name="close" size={14} />
            </button>
          </Tooltip>
        </header>
        <div className="settings-body">
          {showContext && core && member ? <AgentContext core={core} agent={member.name} /> : null}
          <div className="edit-config" hidden={showContext}>
            {limit ? <p className="settings-hint agent-limit">{limit}</p> : null}
            <label className="settings-field stacked">
              <span>Name</span>
              <input
                className="settings-input"
                aria-label="Agent name"
                value={name}
                spellCheck={false}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {nameError ? <p className="settings-hint">{nameError}</p> : null}
            <label className="settings-field stacked">
              <span>Role</span>
              <input
                className="settings-input"
                aria-label="Role"
                value={role}
                placeholder="Optional. One line on the roster and in the prompt."
                onChange={(event) => setRole(event.target.value)}
              />
            </label>
            {core && !creating && member ? (
              <AgentPlacement core={core} agent={member.name} coordinator={member.coordinator} />
            ) : null}
            <div className="settings-field">
              <span>Harness</span>
              <div className="segmented">
                {catalog.map((item) => (
                  <button
                    key={item.harness}
                    type="button"
                    className={item.harness === harness ? "active" : ""}
                    onClick={() => pickHarness(item.harness)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            {entry?.installWarning ? <p className="settings-hint">{entry.installWarning}</p> : null}
            {account ? <AccountStatus rows={[account]} onLogin={onLogin} /> : null}
            <button type="button" className="settings-link" onClick={() => onManageAccounts?.()}>
              Manage accounts
            </button>
            <div className="edit-fixes">
              {keyFixes.map((fix) =>
                fix.kind === "key" ? (
                  <form
                    key={fix.provider}
                    className="settings-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const key = keyDraft.trim();
                      if (!key) return;
                      setKeyError(undefined);
                      void Promise.resolve(onSetKey?.(fix.provider, key))
                        .then(() => setKeyDraft(""))
                        .catch((reason: Error) => setKeyError(reason.message));
                    }}
                  >
                    <input
                      className="settings-input"
                      type="password"
                      aria-label={`${fix.provider} key`}
                      placeholder={`${fix.provider} key`}
                      value={keyDraft}
                      autoComplete="off"
                      onChange={(event) => setKeyDraft(event.target.value)}
                    />
                    <button type="submit" className="settings-action" disabled={!keyDraft.trim()}>
                      Set key
                    </button>
                  </form>
                ) : null,
              )}
            </div>
            {keyError ? <p className="settings-hint">{keyError}</p> : null}
            <label className="settings-field stacked">
              <span>Model</span>
              <select
                className="settings-input"
                aria-label="Model"
                value={chosen ? `${chosen.provider}\n${chosen.model.id}` : ""}
                onChange={(event) => {
                  const [nextProvider, nextModel] = event.target.value.split("\n");
                  setProvider(nextProvider ?? "");
                  setModel(nextModel ?? "");
                  const row = entry?.groups
                    .find((group) => group.provider === nextProvider)
                    ?.models.find((item) => item.id === nextModel);
                  if (!row?.effort) setEffort("");
                  else if (!effort) setEffort(entry?.efforts[0] ?? "");
                }}
              >
                {(entry?.groups ?? []).map((group) => (
                  <optgroup key={group.provider} label={group.label}>
                    {group.models.map((item) => (
                      <option key={`${group.provider}:${item.id}`} value={`${group.provider}\n${item.id}`}>
                        {item.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {efforts.length > 0 ? (
              <div className="settings-field">
                <span>Effort</span>
                <div className="segmented">
                  {efforts.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={item === effort ? "active" : ""}
                      onClick={() => setEffort(item)}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {core ? (
              <ProfileSection
                traits={traits}
                body={profileBody}
                ste={ste}
                onTraits={setTraits}
                onBody={setProfileBody}
                onSte={setSte}
                skills={library}
                selected={selectedSkills}
                onSkills={setSelectedSkills}
                skillText={skillText}
                core={core}
                onLibrary={setLibrary}
              />
            ) : null}
            {core ? <GraphAssign core={core} selected={graphs} onChange={setGraphs} /> : null}
            <div className="settings-field">
              <span>Color</span>
              <ColorPicker value={color} onChange={setColor} />
            </div>
          </div>
        </div>
        <footer className="edit-actions" hidden={showContext}>
          {saveError ? <p className="settings-hint">{saveError}</p> : null}
          <div className="edit-save">
            <button
              type="button"
              className="settings-action primary"
              disabled={Boolean(nameError)}
              onClick={save}
            >
              {creating ? (blocked ? "Create anyway" : "Create") : blocked ? "Save anyway" : "Save"}
            </button>
            {/* Remove sits beside Save; the click only opens the one confirm below. */}
            {!creating && member && !member.coordinator && !confirmRemove ? (
              <button type="button" className="settings-action danger" onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            ) : null}
          </div>
          {!creating && member && !member.coordinator && confirmRemove ? (
            <div className="edit-remove">
              <p className="settings-hint">
                Remove{" "}
                <span className="agent-mark" style={agentStyle(themeColor(member.color))}>
                  {member.name}
                </span>{" "}
                from the roster? The worktree and branch stay on disk.
              </p>
              <button
                type="button"
                className="settings-action danger"
                onClick={() => {
                  void Promise.resolve(onRemove?.()).catch((reason: Error) => setSaveError(reason.message));
                }}
              >
                Remove
              </button>
              <button type="button" className="settings-action" onClick={() => setConfirmRemove(false)}>
                Cancel
              </button>
            </div>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

function selectedModel(entry: HarnessCatalog | undefined, provider: string, model: string) {
  if (!entry) return;
  const group =
    entry.groups.find((item) => item.provider === provider && item.models.some((row) => row.id === model)) ??
    entry.groups.find((item) => item.models.some((row) => row.id === model)) ??
    entry.groups[0];
  const row = group?.models.find((item) => item.id === model) ?? group?.models[0];
  if (!group || !row) return;
  return { provider: group.provider, model: row };
}

/** Library order, then any ref the file still names that the list does not. */
function orderedSkillRefs(library: readonly Skill[], selected: readonly string[]) {
  if (library.length === 0) return [...selected];
  const known = new Set(library.map((skill) => `${skill.scope}/${skill.name}`));
  return [
    ...library.map((skill) => `${skill.scope}/${skill.name}`).filter((ref) => selected.includes(ref)),
    ...selected.filter((ref) => !known.has(ref)),
  ];
}

/** The same mention rule the roster enforces, shown before the save round trip. */
function mentionError(name: string, members: readonly RosterMember[], current: string) {
  const trimmed = name.trim();
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(trimmed))
    return "Use one word: a letter, then letters, digits, _ or -.";
  const taken = members.some((item) => {
    const key = item.name.toLowerCase();
    return key === trimmed.toLowerCase() && key !== current.toLowerCase();
  });
  if (taken) return "That name is already an agent.";
  return;
}
