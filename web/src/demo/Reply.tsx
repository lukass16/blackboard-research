/**
 * The output cards under Blackboard's answers. Every point carries a source chip; pointing at it draws a line
 * to its passage on the PDF, and clicking it scrolls the PDF there.
 */

import { type Card, WORKSPACE_URL } from "./a-lab/conversation";
import { C1, C2, C2_CHECKS, LAB, OPPOSITE, passage, type Tone } from "./a-lab/paper";
import { ClaimEditor, YourRead } from "./ClaimEdit";
import { sourceProps } from "./Connectors";
import { MiniGraph } from "./MiniGraph";
import { useEdits } from "./yours";

export type Show = (passage: string) => void;

const STATUS_WORD = {
  pass: "Pass",
  partial: "Partial",
  fail: "Fail",
  "not reported": "Not reported",
} as const;

const toneOf = (status: string): Tone =>
  status === "fail" ? "fail" : status === "partial" ? "partial" : "evidence";

function Source({
  id,
  passageId,
  tone,
  onShow,
}: {
  id: string;
  passageId: string;
  tone: Tone;
  onShow: Show;
}) {
  return (
    <button
      type="button"
      className={`bb-source tone-${tone}`}
      {...sourceProps(id, passageId, tone)}
      onClick={() => onShow(passageId)}
    >
      {passage(passageId).label}
    </button>
  );
}

function ClaimRow({
  uid,
  claim,
  tone,
  onShow,
  children,
}: {
  uid: string;
  claim: typeof C1;
  tone: Tone;
  onShow: Show;
  children?: React.ReactNode;
}) {
  const { reads, editing, edit } = useEdits();
  const mine = reads[claim.id];
  const open = editing?.claim === claim.id && editing.where === uid;
  return (
    <div className={`bb-claim tone-${tone}${mine ? " is-yours" : ""}`}>
      <div className="bb-claim-top">
        <span className="bb-claim-id">{claim.id.toUpperCase()}</span>
        <span className="bb-claim-text">{mine?.text ?? claim.text}</span>
        <span className="bb-badge">{STATUS_WORD[tone === "fail" ? "fail" : "partial"]}</span>
      </div>
      {open ? (
        <ClaimEditor claim={claim} onDone={() => edit()} />
      ) : (
        <>
          <YourRead claim={claim} />
          <div className="bb-claim-foot">
            <span className="bb-claim-type">{claim.type}</span>
            <span className="bb-claim-tools">
              <button
                type="button"
                className="bb-edit-button"
                onClick={() => edit({ claim: claim.id, where: uid })}
              >
                {mine ? "Edit your read" : "Edit claim"}
              </button>
              <Source id={`${uid}-${claim.id}`} passageId={claim.passage} tone={tone} onShow={onShow} />
            </span>
          </div>
        </>
      )}
      {children}
    </div>
  );
}

function Checks({ uid, onShow }: { uid: string; onShow: Show }) {
  return (
    <details className="bb-checks">
      <summary>
        {C2_CHECKS.length} checks
        <span className="bb-check-dots" aria-hidden="true">
          {C2_CHECKS.map((check) => (
            <span key={check.id} className={`tone-${toneOf(check.status)}`} />
          ))}
        </span>
      </summary>
      {C2_CHECKS.map((check) => {
        const tone = toneOf(check.status);
        return (
          <div key={check.id} className={`bb-check tone-${tone}`}>
            <span className="bb-check-dot" />
            <span className="bb-check-label">{check.label}</span>
            <span className="bb-check-status">{STATUS_WORD[check.status]}</span>
            <p className="bb-check-note">{check.note}</p>
            {check.passage ? (
              <Source id={`${uid}-check-${check.id}`} passageId={check.passage} tone={tone} onShow={onShow} />
            ) : null}
          </div>
        );
      })}
    </details>
  );
}

function ClaimsCard({ uid, marked, onShow }: { uid: string; marked: boolean; onShow: Show }) {
  return (
    <div className="bb-card bb-claims">
      <ClaimRow uid={uid} claim={C1} tone="partial" onShow={onShow} />
      <ClaimRow uid={uid} claim={C2} tone="fail" onShow={onShow}>
        {marked ? <p className="bb-lab-line">Your lab: don't rely on C2</p> : null}
        <Checks uid={uid} onShow={onShow} />
      </ClaimRow>
    </div>
  );
}

function OppositeCard({ uid, onShow }: { uid: string; onShow: Show }) {
  return (
    <div className="bb-card bb-opposite tone-fail">
      <div className="bb-opposite-top">
        <span>Other explanation</span>
        <span className="bb-open">Open</span>
      </div>
      <p className="bb-opposite-text">{OPPOSITE.text}</p>
      <p className="bb-opposite-row">
        <span>Control</span>
        {OPPOSITE.control}
      </p>
      <p className="bb-opposite-row">
        <span>Found</span>
        {OPPOSITE.found}
      </p>
      <div className="bb-sources">
        <Source id={`${uid}-rietveld`} passageId={OPPOSITE.passage} tone="fail" onShow={onShow} />
      </div>
    </div>
  );
}

function C1Card({ uid, onShow }: { uid: string; onShow: Show }) {
  return (
    <div className="bb-card bb-claims">
      <ClaimRow uid={uid} claim={C1} tone="partial" onShow={onShow}>
        <dl className="bb-fields">
          {C1.fields.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="bb-sources">
          <Source id={`${uid}-xrd`} passageId="xrd" tone="partial" onShow={onShow} />
        </div>
      </ClaimRow>
    </div>
  );
}

function MarkCard() {
  return (
    <div className="bb-card bb-mark tone-fail">
      <div className="bb-mark-top">
        <span className="bb-claim-id">C2</span>
        <strong>Don't rely on it</strong>
        <span className="bb-mark-who">{LAB.member}</span>
      </div>
      <p className="bb-mark-note">{LAB.note}</p>
    </div>
  );
}

export function OutputCard({
  card,
  uid,
  marked,
  onShow,
}: {
  card: Card;
  uid: string;
  marked: boolean;
  onShow: Show;
}) {
  if (card === "claims") return <ClaimsCard uid={uid} marked={marked} onShow={onShow} />;
  if (card === "opposite") return <OppositeCard uid={uid} onShow={onShow} />;
  if (card === "c1") return <C1Card uid={uid} onShow={onShow} />;
  if (card === "graph") return <MiniGraph />;
  if (card === "mark") return <MarkCard />;
  return (
    <a className="bb-card bb-workspace-link" href={WORKSPACE_URL}>
      <span>Open the workspace</span>
      <span aria-hidden="true">→</span>
    </a>
  );
}
