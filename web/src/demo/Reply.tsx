/**
 * The channel: the paper sent in, and Blackboard's one reply. The reply streams step by step. Every point it
 * makes carries a source chip, and the chip is linked to the passage on the PDF.
 */

import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import chalk from "../brand/blackboard-chalk.png";
import { C1, C2, C2_CHECKS, HEADLINE, LAB, OPPOSITE, PAPER, passage, type Tone } from "./a-lab/paper";
import { ANALYZE, CONNECT, LAB_AT, S, SUMMARY } from "./a-lab/script";
import { sourceProps } from "./Connectors";
import { enterFrom, useCue, useTyped } from "./clock";
import { MiniGraph } from "./MiniGraph";
import type { Cue } from "./machine";

const ease = [0.22, 0.9, 0.3, 1] as const;

function Appear({
  state,
  at,
  y = 10,
  className,
  children,
  layout,
}: {
  state: number;
  at: number;
  y?: number;
  className?: string;
  children: ReactNode;
  layout?: boolean;
}) {
  const cue = useCue(state, at);
  if (cue === "hidden") return null;
  return (
    <motion.div
      layout={layout}
      className={className}
      initial={enterFrom(cue, { opacity: 0, y })}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
    >
      {children}
    </motion.div>
  );
}

function Source({ id, passageId, tone, cue }: { id: string; passageId: string; tone: Tone; cue?: Cue }) {
  return (
    <motion.button
      type="button"
      className={`bb-source tone-${tone}`}
      {...sourceProps(id, passageId, tone)}
      initial={cue ? enterFrom(cue, { opacity: 0, scale: 0.8 }) : false}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 380, damping: 22 }}
    >
      {passage(passageId).label}
    </motion.button>
  );
}

function Step({
  at,
  until,
  title,
  children,
}: {
  at: number;
  until: number;
  title: string;
  children: ReactNode;
}) {
  const cue = useCue(S.analyze, at);
  const done = useCue(S.analyze, until) !== "hidden";
  if (cue === "hidden") return null;
  return (
    <motion.section
      className="bb-step"
      initial={enterFrom(cue, { opacity: 0, y: 12 })}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
    >
      <header className="bb-step-head">
        <span className={`bb-step-mark${done ? " is-done" : ""}`} aria-hidden="true" />
        <h3>{title}</h3>
      </header>
      <div className="bb-step-body">{children}</div>
    </motion.section>
  );
}

function Typed({ state, at, text }: { state: number; at: number; text: string }) {
  const shown = useTyped(state, at, text);
  return (
    <p className="bb-prose">
      {shown}
      {shown.length < text.length ? <span className="bb-caret" /> : null}
    </p>
  );
}

export function UserMessage() {
  return (
    <Appear state={S.analyze} at={ANALYZE.message} className="bb-message bb-message-user">
      <p className="bb-prose">Read this paper. What can we rely on?</p>
      <a className="bb-doi" href={PAPER.doi} target="_blank" rel="noreferrer">
        {PAPER.doi.replace("https://", "")}
      </a>
      <span className="bb-file">
        <span className="bb-file-icon">PDF</span>
        {PAPER.file} · {PAPER.pages} pages
      </span>
    </Appear>
  );
}

function ClaimCard({ claim, tone, anchor }: { claim: typeof C1; tone: Tone; anchor: string }) {
  return (
    <div className={`bb-claim tone-${tone}`} data-anchor={anchor}>
      <div className="bb-claim-top">
        <span className="bb-claim-id">{claim.id.toUpperCase()}</span>
        <span className="bb-claim-type">{claim.type}</span>
      </div>
      <p className="bb-claim-text">{claim.text}</p>
      <dl className="bb-fields">
        {claim.fields.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function CutStep() {
  const headline = useCue(S.analyze, ANALYZE.headline);
  const landed = useCue(S.analyze, ANALYZE.landed);
  const split = useCue(S.analyze, ANALYZE.split);
  const c1 = useCue(S.analyze, ANALYZE.c1);
  const c2 = useCue(S.analyze, ANALYZE.c2);
  return (
    <Step at={ANALYZE.cut} until={ANALYZE.audit} title="Cut the headline into claims">
      <Typed
        state={S.analyze}
        at={ANALYZE.cut + 200}
        text="The abstract makes one headline. It holds two claims that need different evidence."
      />
      {headline !== "hidden" ? (
        <Source id="headline" passageId="headline" tone="claim" cue={headline} />
      ) : null}
      <div className="bb-cut" data-anchor="headline-card">
        <AnimatePresence mode="popLayout" initial={false}>
          {landed !== "hidden" && split === "hidden" ? (
            <motion.blockquote
              key="headline"
              className="bb-quote"
              initial={enterFrom(landed, { opacity: 0 })}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, scale: 0.96, filter: "blur(4px)" }}
              transition={{ duration: 0.35 }}
            >
              “{HEADLINE.text}”
            </motion.blockquote>
          ) : null}
          {split !== "hidden" ? (
            <motion.div
              key="split"
              className="bb-claims"
              initial={enterFrom(split, { opacity: 0 })}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
            >
              {[
                { claim: C1, cue: c1, x: -30 },
                { claim: C2, cue: c2, x: 30 },
              ].map(({ claim, cue, x }) => (
                <motion.div
                  key={claim.id}
                  className="bb-claim-slot"
                  initial={enterFrom(split, { opacity: 0, x, scale: 0.92 })}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 260, damping: 24 }}
                >
                  <ClaimCard claim={claim} tone="claim" anchor={`card-${claim.id}`} />
                  {cue !== "hidden" ? (
                    <Source id={claim.id} passageId={claim.passage} tone="claim" cue={cue} />
                  ) : null}
                </motion.div>
              ))}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </Step>
  );
}

const STATUS_WORD = {
  pass: "Pass",
  partial: "Partial",
  fail: "Fail",
  "not reported": "Not reported",
} as const;
const toneOf = (status: string): Tone =>
  status === "fail" ? "fail" : status === "partial" ? "partial" : "evidence";

function CheckRow({ index }: { index: number }) {
  const check = C2_CHECKS[index];
  const at = ANALYZE.checks[index];
  const cue = useCue(S.analyze, at);
  const started = useCue(S.analyze, at - 600);
  if (started === "hidden") return null;
  if (cue === "hidden")
    return (
      <motion.div className="bb-check is-pending" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <span className="bb-check-dot" />
        <span className="bb-check-label">{check.label}</span>
        <span className="bb-shimmer">Reading</span>
      </motion.div>
    );
  const tone = toneOf(check.status);
  return (
    <motion.div
      className={`bb-check tone-${tone}`}
      initial={enterFrom(cue, { opacity: 0.4 })}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
    >
      <motion.span
        className="bb-check-dot"
        initial={enterFrom(cue, { scale: 0.2 })}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 500, damping: 16 }}
      />
      <span className="bb-check-label">{check.label}</span>
      <span className="bb-check-status">{STATUS_WORD[check.status]}</span>
      <p className="bb-check-note">{check.note}</p>
      {check.passage ? (
        <Source id={`check-${check.id}`} passageId={check.passage} tone={tone} cue={cue} />
      ) : null}
    </motion.div>
  );
}

function Opposite() {
  const cue = useCue(S.analyze, ANALYZE.opposite);
  const found = useCue(S.analyze, ANALYZE.opposite + 500);
  if (cue === "hidden") return null;
  return (
    <motion.div
      className="bb-opposite"
      initial={enterFrom(cue, { opacity: 0, y: 10 })}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
    >
      <div className="bb-opposite-top">
        <span>Other explanation</span>
        <span className="bb-open">Open</span>
      </div>
      <p className="bb-opposite-text">{OPPOSITE.text}</p>
      <p className="bb-opposite-row">
        <span>Control</span>
        {OPPOSITE.control}
      </p>
      {found !== "hidden" ? (
        <motion.p
          className="bb-opposite-row"
          initial={enterFrom(found, { opacity: 0 })}
          animate={{ opacity: 1 }}
        >
          <span>Found</span>
          {OPPOSITE.found}
          <Source id="opposite" passageId={OPPOSITE.passage} tone="fail" cue={found} />
        </motion.p>
      ) : null}
    </motion.div>
  );
}

function Reading({ state, onAccept }: { state: number; onAccept: () => void }) {
  const accepting = useCue(S.analyze, ANALYZE.accept) !== "hidden";
  const mark = useCue(S.lab, LAB_AT.mark);
  const note = useTyped(S.lab, LAB_AT.note, LAB.note);
  const verdict = useCue(S.lab, LAB_AT.verdict);
  const accepted = mark !== "hidden";
  return (
    <div className="bb-reading">
      <div className="bb-reading-row">
        <span className="bb-claim-id">C1</span>
        <span className="bb-reading-text">{C1.text}</span>
        <span className="bb-badge tone-partial">Partial</span>
      </div>
      <div className="bb-reading-row">
        <span className="bb-claim-id">C2</span>
        <span className="bb-reading-text">{C2.text}</span>
        <span className="bb-badge tone-fail">Fail</span>
      </div>
      <div className={`bb-flag${accepted ? " is-accepted" : ""}`} data-anchor="flag">
        <div className="bb-flag-top">
          <span className="bb-flag-dot" />
          <span>The measurement does not fit C2.</span>
          <span data-src="check-metric" className="bb-flag-src">
            {passage("simulated").label}
          </span>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {accepted ? (
            <motion.div
              key="mark"
              className="bb-mark"
              initial={enterFrom(mark, { opacity: 0, y: 6 })}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
            >
              <span className="bb-mark-who">{LAB.member} · accepted</span>
              <p className="bb-mark-note">
                {note}
                {note.length < LAB.note.length ? <span className="bb-caret" /> : null}
              </p>
            </motion.div>
          ) : (
            <motion.div key="actions" className="bb-flag-actions" exit={{ opacity: 0 }}>
              <button
                type="button"
                className={`bb-button bb-primary${accepting && state === S.analyze ? " is-breathing" : ""}`}
                onClick={onAccept}
                disabled={state < S.analyze}
              >
                Accept
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {verdict !== "hidden" ? (
        <motion.div
          className="bb-verdict"
          initial={enterFrom(verdict, { opacity: 0, scale: 0.94 })}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ type: "spring", stiffness: 320, damping: 22 }}
        >
          <span>Our lab</span>
          <strong className="tone-fail">Don't rely on C2</strong>
        </motion.div>
      ) : null}
    </div>
  );
}

export function Reply({
  state,
  onAccept,
  onConnect,
}: {
  state: number;
  onAccept: () => void;
  onConnect: () => void;
}) {
  const header = useCue(S.analyze, ANALYZE.header);
  if (header === "hidden") return null;
  return (
    <motion.article
      className="bb-message bb-reply"
      initial={enterFrom(header, { opacity: 0, y: 10 })}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease }}
    >
      <header className="bb-reply-head">
        <img src={chalk} alt="" className="bb-avatar" />
        <span className="bb-agent-name">Blackboard</span>
      </header>
      <div className="bb-paper-card">
        <span className="bb-paper-card-kicker">
          {PAPER.venue.split(" ")[0]} · {PAPER.year}
        </span>
        <p className="bb-paper-card-title">{PAPER.title}</p>
        <span className="bb-paper-card-meta">{PAPER.authors}</span>
      </div>

      <Step at={ANALYZE.read} until={ANALYZE.cut} title="Read the paper">
        <Typed
          state={S.analyze}
          at={ANALYZE.read + 200}
          text="Twelve pages from Nature, 2023. The headline sits in the abstract on page 1."
        />
        <ReadChip />
      </Step>

      <CutStep />

      <Step at={ANALYZE.audit} until={ANALYZE.reading} title="Check C2: The targets were new.">
        <div className="bb-checks">
          {C2_CHECKS.map((check, index) => (
            <CheckRow key={check.id} index={index} />
          ))}
        </div>
        <Opposite />
      </Step>

      <Step at={ANALYZE.reading} until={ANALYZE.reading + 1} title="First reading">
        <Reading state={state} onAccept={onAccept} />
      </Step>

      <Appear state={S.lab} at={LAB_AT.connect} y={14}>
        <ConnectCard state={state} onConnect={onConnect} />
      </Appear>
    </motion.article>
  );
}

function ReadChip() {
  const cue = useCue(S.analyze, ANALYZE.readChip);
  return cue === "hidden" ? null : <Source id="read" passageId="title" tone="evidence" cue={cue} />;
}

function ConnectCard({ state, onConnect }: { state: number; onConnect: () => void }) {
  const open = state >= S.connect;
  const breathing = useCue(S.lab, LAB_AT.connect + 600) === "live" && state === S.lab;
  const summary = useTyped(S.connect, CONNECT.summary, SUMMARY, 70);
  return (
    <motion.div layout className={`bb-connect${open ? " is-open" : ""}`} transition={{ duration: 0.5, ease }}>
      <motion.button
        layout="position"
        type="button"
        className={`bb-connect-head${breathing ? " is-breathing" : ""}`}
        onClick={onConnect}
      >
        <span className="bb-connect-title">How these claims connect</span>
        <span className="bb-connect-sub">5 papers and one lab note touch C1 or C2</span>
      </motion.button>
      {open ? (
        <motion.div
          className="bb-connect-body"
          initial={state === S.connect ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, delay: 0.2 }}
        >
          <MiniGraph />
          <p className="bb-prose bb-summary">
            {summary}
            {summary.length < SUMMARY.length && state === S.connect && summary.length > 0 ? (
              <span className="bb-caret" />
            ) : null}
          </p>
        </motion.div>
      ) : null}
    </motion.div>
  );
}
