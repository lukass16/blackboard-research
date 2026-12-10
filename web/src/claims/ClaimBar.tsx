/**
 * Accept, overrule, and pin, on the open highlight. Overrule crosses the reading
 * out. It does not remove the highlight. Cite puts that passage in the composer.
 */

import { useState } from "react";
import { PaneControls } from "../shell/pane-slot";
import type { Claim, LabAction } from "./model";

export function ClaimBar({
  claim,
  onLab,
  onCite,
}: {
  claim?: Claim;
  onLab: (id: string, action: LabAction, note: string) => void;
  onCite: (claim: Claim) => void;
}) {
  const [pin, setPin] = useState(false);
  const [note, setNote] = useState("");
  if (!claim) return null;
  return (
    <PaneControls>
      <button type="button" onClick={() => onCite(claim)}>
        Cite
      </button>
      <button type="button" onClick={() => onLab(claim.id, "accept", "")}>
        Accept
      </button>
      <button type="button" onClick={() => onLab(claim.id, "overrule", "")}>
        Overrule
      </button>
      <button type="button" onClick={() => setPin((open) => !open)}>
        Pin
      </button>
      {pin ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (note.trim()) onLab(claim.id, "pin", note.trim());
            setPin(false);
            setNote("");
          }}
        >
          <input
            className="claim-pin"
            aria-label="Your objection"
            value={note}
            placeholder="Your objection"
            onChange={(event) => setNote(event.target.value)}
          />
        </form>
      ) : null}
    </PaneControls>
  );
}
