/**
 * The Knowledge window: the lab's library as a graph, over the channel and the paper. Lenses regroup the
 * same nodes by paper, by method, or by year. A node opens its row: the claim, the words it was cut from, and
 * how it connects.
 */

import { AnimatePresence, motion } from "motion/react";
import { CLAIMS, claimLinks, type LinkKind, PAPERS } from "./a-lab/knowledge";
import { KNOWLEDGE, S } from "./a-lab/script";
import { useCue } from "./clock";
import { LENSES, type Lens } from "./graph-layout";
import { KnowledgeGraph } from "./KnowledgeGraph";

const LINK_WORD: Record<LinkKind, [string, string]> = {
  support: ["Supports", "Supported by"],
  conflict: ["Conflicts with", "Contested by"],
  qualify: ["Qualifies", "Qualified by"],
  depend: ["Depends on", "Relied on by"],
};

const PDF_PASSAGE: Record<string, string> = { c1: "made", c2: "new", o1: "rietveld" };

const titleOf = (id: string) =>
  CLAIMS.find((row) => row.id === id)?.title ?? PAPERS.find((row) => row.id === id)?.meta.short ?? id;

export function KnowledgeWindow({
  state,
  lens,
  origin,
  selected,
  onLens,
  onSelect,
  onClose,
  onShowPassage,
}: {
  state: number;
  lens: Lens;
  origin: string;
  selected?: string;
  onLens: (lens: Lens) => void;
  onSelect: (id: string | undefined) => void;
  onClose: () => void;
  onShowPassage: (passage: string) => void;
}) {
  const lensCue = useCue(S.knowledge, KNOWLEDGE.lens);
  const breathe = state === S.knowledge && lensCue === "live";
  const claims = CLAIMS.length;
  return (
    <motion.section
      className="bb-window"
      aria-label="Lab library"
      style={{ transformOrigin: origin }}
      initial={{ opacity: 0, scale: 0.32, borderRadius: 40 }}
      animate={{ opacity: 1, scale: 1, borderRadius: 20 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.65, ease: [0.2, 0.9, 0.25, 1] }}
    >
      <header className="bb-window-head">
        <div>
          <h2>Lab library</h2>
          <p>
            {PAPERS.length} papers · {claims} claims
          </p>
        </div>
        <div className="bb-lenses" role="tablist" aria-label="Lens">
          {LENSES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={lens === item.id}
              className={`bb-lens${lens === item.id ? " is-on" : ""}${breathe && item.id === "methods" ? " is-breathing" : ""}`}
              onClick={() => onLens(item.id)}
            >
              {lens === item.id ? <motion.span layoutId="bb-lens-pill" className="bb-lens-pill" /> : null}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="bb-icon-button" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>
      <div className="bb-window-body">
        <KnowledgeGraph lens={lens} selected={selected} onSelect={onSelect} />
        <Legend />
        <AnimatePresence>
          {selected ? (
            <Detail
              key={selected}
              id={selected}
              onClose={() => onSelect(undefined)}
              onShowPassage={onShowPassage}
            />
          ) : null}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}

function Legend() {
  return (
    <ul className="bb-legend">
      {(
        [
          ["support", "Supports"],
          ["conflict", "Conflicts"],
          ["qualify", "Qualifies"],
          ["depend", "Depends on"],
        ] as const
      ).map(([kind, label]) => (
        <li key={kind}>
          <svg viewBox="0 0 28 8" aria-hidden="true">
            <path className={`bb-edge kind-${kind}`} d="M 1 4 L 27 4" />
          </svg>
          {label}
        </li>
      ))}
    </ul>
  );
}

function Detail({
  id,
  onClose,
  onShowPassage,
}: {
  id: string;
  onClose: () => void;
  onShowPassage: (passage: string) => void;
}) {
  const claim = CLAIMS.find((row) => row.id === id);
  const paper = PAPERS.find((row) => row.id === (claim ? claim.paper : id));
  const links = claimLinks().filter((link) => link.source === id || link.target === id);
  const kicker = claim
    ? claim.meta.role === "hypothesis"
      ? "Our lab · hypothesis"
      : claim.meta.role === "objection"
        ? "Blackboard · open objection"
        : "Claim"
    : "Paper";
  return (
    <motion.aside
      className="bb-detail"
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{ duration: 0.3, ease: "easeOut" }}
    >
      <div className="bb-detail-top">
        <span className="bb-detail-kicker">{kicker}</span>
        <button type="button" className="bb-icon-button" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <h3>{claim ? claim.title : paper?.title}</h3>
      {claim ? <blockquote className="bb-detail-quote">“{claim.excerpt}”</blockquote> : null}
      {paper ? (
        <p className="bb-detail-paper">
          {paper.authors}. <em>{paper.venue}</em>, {paper.year}.
        </p>
      ) : null}
      {links.length ? (
        <ul className="bb-detail-links">
          {links.map((link) => {
            const outgoing = link.source === id;
            const other = outgoing ? link.target : link.source;
            return (
              <li key={link.id}>
                <span className={`bb-link-kind kind-${link.kind}`}>
                  {LINK_WORD[link.kind][outgoing ? 0 : 1]}
                </span>
                {titleOf(other)}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="bb-detail-actions">
        {PDF_PASSAGE[id] ? (
          <button
            type="button"
            className="bb-button bb-primary"
            onClick={() => onShowPassage(PDF_PASSAGE[id])}
          >
            Show in the PDF
          </button>
        ) : null}
        {paper ? (
          <a className="bb-button" href={paper.url} target="_blank" rel="noreferrer">
            Open paper
          </a>
        ) : null}
      </div>
    </motion.aside>
  );
}
