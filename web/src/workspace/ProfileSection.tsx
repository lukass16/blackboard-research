import { composeProfile, TRAITS, toggleTraits, traitBlock } from "@lilac/core/profiles";
import type { Skill } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { SkillPicker, skillRef } from "../settings/skill-library";
import { Tooltip } from "../shell/Tooltip";

/**
 * The Profile field of the Edit agent modal: trait chips, the STE switch, assigned skills, and custom text.
 * STE is not a trait. The coordinator starts on. Any agent can turn it off or on.
 * Assigned skills are chips. Add skill opens the library. None are on until someone adds one.
 * The STE switch applies on the next message. It does not wait for a new process.
 */
export function ProfileSection({
  traits,
  body,
  ste,
  onTraits,
  onBody,
  onSte,
  skills,
  selected = [],
  onSkills,
  skillText = "",
  core,
  onLibrary,
}: {
  traits: readonly string[];
  body: string;
  ste: boolean;
  onTraits: (traits: string[]) => void;
  onBody: (body: string) => void;
  onSte: (ste: boolean) => void;
  /** The library. Absent in a test that only renders traits. */
  skills?: readonly Skill[];
  selected?: readonly string[];
  onSkills?: (skills: string[]) => void;
  /** Procedure text of the checked skills, for the composed preview. */
  skillText?: string;
  core?: Core;
  /** The library after create or import. */
  onLibrary?: (skills: Skill[]) => void;
}) {
  const [showComposed, setShowComposed] = useState(false);
  const [picking, setPicking] = useState(false);
  // Escape closes the picker and leaves the agent modal open.
  useEffect(() => {
    if (!picking) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      setPicking(false);
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [picking]);
  return (
    <section className="settings-field stacked profile-section">
      <span>Profile</span>
      <div className="profile-traits">
        <span className="profile-chips">
          <Tooltip label="Simplified Technical English for text the user reads. Applies on the next message.">
            <button
              type="button"
              className="profile-chip"
              aria-pressed={ste}
              data-tip="Simplified Technical English for text the user reads. Applies on the next message."
              onClick={() => onSte(!ste)}
            >
              STE
            </button>
          </Tooltip>
          {TRAITS.map((trait) => {
            const on = traits.includes(trait.id);
            const reason = traitBlock(traits, trait.id);
            return (
              <Tooltip key={trait.id} label={reason ?? trait.description}>
                <button
                  type="button"
                  className="profile-chip"
                  aria-pressed={on}
                  aria-disabled={reason ? true : undefined}
                  data-tip={reason ?? trait.description}
                  onClick={() => {
                    if (reason) return;
                    onTraits(toggleTraits(traits, trait.id));
                  }}
                >
                  {trait.label}
                </button>
              </Tooltip>
            );
          })}
        </span>
      </div>
      {skills ? (
        <div className="profile-skills">
          <span className="profile-chips">
            {selected.map((ref) => {
              const skill = skills.find((item) => skillRef(item) === ref);
              const name = skill?.name ?? ref.slice(ref.indexOf("/") + 1);
              return (
                <span key={ref} className="profile-chip skill-assigned">
                  {name}
                  <button
                    type="button"
                    className="skill-chip-remove"
                    aria-label={`Remove ${name}`}
                    onClick={() => onSkills?.(selected.filter((item) => item !== ref))}
                  >
                    ×
                  </button>
                </span>
              );
            })}
            <button
              type="button"
              className="profile-chip skill-add"
              aria-expanded={picking}
              onClick={() => setPicking((open) => !open)}
            >
              + Add skill
            </button>
          </span>
          {picking ? (
            <SkillPicker
              core={core}
              skills={skills}
              selected={selected}
              onLibrary={onLibrary}
              onAdd={(ref) => {
                if (!selected.includes(ref)) onSkills?.([...selected, ref]);
              }}
            />
          ) : null}
        </div>
      ) : null}
      <details className="profile-disclosure">
        <summary>Custom</summary>
        <textarea
          className="settings-input profile-text"
          placeholder="Instructions for this agent: how it should work, what to avoid. Applies on the next message."
          value={body}
          rows={4}
          aria-label="Profile text"
          onChange={(event) => onBody(event.target.value)}
        />
        <button type="button" className="profile-show" onClick={() => setShowComposed((open) => !open)}>
          {showComposed ? "Hide composed" : "Show composed"}
        </button>
        {showComposed ? (
          <pre className="profile-composed">{composeProfile(traits, body, skillText)}</pre>
        ) : null}
      </details>
    </section>
  );
}
