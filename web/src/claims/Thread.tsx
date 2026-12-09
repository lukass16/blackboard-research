/**
 * The chat column. The paper link starts in the box. Claim cards are the marks
 * on the open paper, and citing one puts that passage into the next message.
 */

import { useState } from "react";
import { CHECK_LABEL, type Claim, type LabAction, VERDICT_LABEL } from "./model";

export type Line = { id: string; who: "you" | "blackboard"; text: string };

const chipOf = (claim: Claim) => {
  if (claim.checks.some((check) => check.status === "fail" && !check.struck)) return "fail";
  if (claim.checks.some((check) => check.status === "partial" && !check.struck)) return "partial";
  if (claim.checks.some((check) => check.status === "pass")) return "pass";
  return "not reported";
};

export function Thread({
  lines,
  claims,
  selected,
  lens,
  draft,
  busy,
  onDraft,
  onSubmit,
  onFile,
  onSelect,
  onCite,
  onLab,
}: {
  lines: Line[];
  claims: Claim[];
  selected?: string;
  lens?: string;
  draft: string;
  busy?: string;
  onDraft: (text: string) => void;
  onSubmit: () => void;
  onFile: (file: File) => void;
  onSelect: (id: string) => void;
  onCite: (claim: Claim) => void;
  onLab: (id: string, action: LabAction, note: string) => void;
}) {
  return (
    <section className="chat" aria-label="Chat">
      <header className="chat-bar">
        <p>Blackboard</p>
        {lens ? <span>{lens}</span> : null}
      </header>
      <div className="chat-log">
        {lines.length === 0 ? <p className="chat-quiet">The paper is in the box. Press Enter.</p> : null}
        {lines.map((line) => (
          <p key={line.id} className={line.who === "you" ? "chat-you" : "chat-note"}>
            {line.text}
          </p>
        ))}
        {busy ? <p className="chat-note">{busy}</p> : null}
        {claims.length ? (
          <ul className="chat-cards">
            {claims.map((claim) => (
              <ClaimCard
                key={claim.id}
                claim={claim}
                open={claim.id === selected}
                onSelect={() => onSelect(claim.id)}
                onCite={() => onCite(claim)}
                onLab={(action, note) => onLab(claim.id, action, note)}
              />
            ))}
          </ul>
        ) : null}
      </div>
      <form
        className="chat-box"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <textarea
          aria-label="Message"
          rows={2}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onSubmit();
            }
          }}
        />
        <div className="chat-actions">
          <label className="chat-file">
            PDF or HTML
            <input
              type="file"
              accept="application/pdf,.pdf,text/html,.html"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) onFile(file);
                event.target.value = "";
              }}
            />
          </label>
          <button type="submit">Enter</button>
        </div>
      </form>
    </section>
  );
}

function ClaimCard({
  claim,
  open,
  onSelect,
  onCite,
  onLab,
}: {
  claim: Claim;
  open: boolean;
  onSelect: () => void;
  onCite: () => void;
  onLab: (action: LabAction, note: string) => void;
}) {
  const [pin, setPin] = useState(false);
  const [note, setNote] = useState("");
  const status = chipOf(claim);
  const shown = claim.checks.filter((check) => check.status !== "not reported" || check.note);
  return (
    <li>
      <article className={open ? "claim open" : "claim"} data-status={status}>
        <button type="button" className="claim-open" onClick={onSelect}>
          <span className="claim-loc">{claim.locator}</span>
          <span className="claim-text">{claim.text}</span>
          <span className="claim-chip" data-status={status}>
            {status}
          </span>
        </button>
        {claim.aside ? <p className="claim-aside">{claim.aside}</p> : null}
        {claim.lab?.verdict ? <p className="claim-lab">Our lab: {VERDICT_LABEL[claim.lab.verdict]}</p> : null}
        {open ? (
          <div className="claim-more">
            <p className="claim-excerpt">{claim.excerpt}</p>
            {shown.length ? (
              <ul className="claim-checks">
                {shown.map((check) => (
                  <li
                    key={check.id}
                    data-status={check.status}
                    className={check.struck ? "struck" : undefined}
                  >
                    <span>{CHECK_LABEL[check.id]}</span>
                    <em>{check.status}</em>
                    {check.note ? <small>{check.note}</small> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {claim.opposite ? (
              <p className={claim.opposite.open ? "claim-opposite open" : "claim-opposite"}>
                {claim.opposite.text}
              </p>
            ) : null}
            <div className="claim-lab-actions">
              <button type="button" onClick={onCite}>
                Cite
              </button>
              <button type="button" onClick={() => onLab("accept", "")}>
                Accept
              </button>
              <button type="button" onClick={() => onLab("overrule", "")}>
                Overrule
              </button>
              <button type="button" onClick={() => setPin(true)}>
                Pin
              </button>
            </div>
            {pin ? (
              <form
                className="claim-pin"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (note.trim()) onLab("pin", note.trim());
                  setPin(false);
                  setNote("");
                }}
              >
                <input
                  aria-label="Your objection"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Your objection"
                />
              </form>
            ) : null}
          </div>
        ) : null}
      </article>
    </li>
  );
}
