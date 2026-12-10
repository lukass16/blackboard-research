/**
 * Where the reader says "no, actually": their wording of a claim, a note, or both. It opens from a claim in
 * the chat or from its highlight on the paper, and saves to the same place, so the cards and the graph agree.
 */

import { useState } from "react";
import type { DemoClaim } from "./a-lab/paper";
import { useEdits } from "./yours";

export function ClaimEditor({ claim, onDone }: { claim: DemoClaim; onDone: () => void }) {
  const { reads, save } = useEdits();
  const mine = reads[claim.id];
  const [text, setText] = useState(mine?.text ?? claim.text);
  const [note, setNote] = useState(mine?.note ?? "");
  const submit = () => {
    save(claim.id, claim.text, text, note);
    onDone();
  };
  return (
    <form
      className="bb-edit"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onDone();
      }}
    >
      <label className="bb-edit-field">
        <span className="bb-edit-label">Claim</span>
        <textarea
          rows={2}
          value={text}
          // biome-ignore lint/a11y/noAutofocus: the editor opens on a click that asked to type
          autoFocus
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
        />
      </label>
      <label className="bb-edit-field">
        <span className="bb-edit-label">Your note</span>
        <input
          value={note}
          placeholder="What you think, or what you would check"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <div className="bb-edit-actions">
        {mine ? (
          <button
            type="button"
            className="bb-edit-reset"
            onClick={() => {
              save(claim.id, claim.text, claim.text, "");
              onDone();
            }}
          >
            Use Blackboard's
          </button>
        ) : null}
        <button type="button" className="bb-pane-button" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="bb-pane-button bb-save">
          Save
        </button>
      </div>
    </form>
  );
}

/** The reader's wording and note under a claim, with Blackboard's wording kept for reference. */
export function YourRead({ claim }: { claim: DemoClaim }) {
  const mine = useEdits().reads[claim.id];
  if (!mine) return null;
  return (
    <>
      {mine.text ? <p className="bb-was">Blackboard: {claim.text}</p> : null}
      {mine.note ? (
        <p className="bb-your-note">
          <span className="bb-you">You</span>
          {mine.note}
        </p>
      ) : null}
    </>
  );
}
