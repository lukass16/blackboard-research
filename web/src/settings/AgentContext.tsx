import type { AgentAnalysis, ContextCategory, DreamResult } from "@lilac/core/protocol";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { Core } from "../core";
import { AgentGraphs } from "../graph/AgentGraphs";
import { Icon } from "../shell/Icon";
import { shortAgo } from "../workspace/chat";
import { MemoryPanel } from "./MemoryTiles";
import { SkillProposals } from "./SkillProposals";

const compact = (tokens: number) =>
  tokens >= 1000 ? `${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(tokens);
const percent = (share: number) =>
  share > 0 && share < 0.001
    ? "<0.1%"
    : `${share >= 0.1 ? Math.round(share * 100) : (share * 100).toFixed(1)}%`;

/** One saturated color per category, fixed so a category keeps its color between agents and dreams. */
const CATEGORY_COLOR: Record<ContextCategory["id"], string> = {
  conversation: "#4f86ff",
  profile: "#ff3dc8",
  "assigned-skills": "#ffd52e",
  "skill-index": "#3dff8a",
  rules: "#ff4d4d",
  style: "#ff9a1f",
  summary: "#1fd6d6",
  tasks: "#a6e22e",
  memory: "var(--text)",
  notepad: "var(--text-2)",
  "thread-notes": "var(--text-2)",
};

const SKIPPED = {
  busy: "Busy right now.",
  request: "A request is still open.",
  "no context": "Nothing to prune yet.",
  "empty reply": "No memory came back, so nothing changed.",
} as const;

const DONUT = { size: 200, stroke: 9 };
/** Space between neighbouring segments along the ring, in px. */
const GAP = 4;

/**
 * One agent's context at a glance: a donut of share by category around the token total, a short legend,
 * skills as chips, and Dream. Counts are character estimates of what Lilac sent the session.
 */
export function ContextView({
  analysis,
  dreaming,
  note,
  onDream,
  memory,
  graphs,
  proposals,
  now = Date.now(),
}: {
  analysis?: AgentAnalysis;
  dreaming: boolean;
  note?: string;
  onDream: () => void;
  /** The memory tiles, above the Dream footer. */
  memory?: ReactNode;
  /** Thumbnails of the agent's graphs, above the skills. */
  graphs?: ReactNode;
  /** Skills the agent proposed, waiting for Accept. */
  proposals?: ReactNode;
  now?: number;
}) {
  // The arcs grow from nothing once mounted, so the ring animates in.
  const [drawn, setDrawn] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const loaded = analysis !== undefined;
  useEffect(() => {
    if (!loaded) return;
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, [loaded]);
  if (!analysis) return <p className="ctx-meta">Reading context…</p>;
  const { categories, skills } = analysis;
  const last = analysis.lastDream;
  const radius = (DONUT.size - DONUT.stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const usedShare = analysis.totalTokens / analysis.windowTokens;
  // Each segment is its share of the whole window, so the unused rest stays an empty track.
  // A long segment gets round caps (they add half a stroke per end, so the dash is shortened to match).
  // One too short for that is a flat sliver, so a small context still shows each category.
  let offset = 0;
  const arcs = categories.map((category) => {
    const length = (category.tokens / analysis.windowTokens) * circumference;
    const round = length >= DONUT.stroke + GAP * 2;
    const dash = round ? length - DONUT.stroke - GAP : Math.max(length - 1, 0.8);
    const arc = {
      id: category.id,
      round,
      dash,
      offset: offset + (round ? DONUT.stroke / 2 + GAP / 2 : 0.5),
    };
    offset += length;
    return arc;
  });
  const window = `${compact(analysis.windowTokens)}`;
  return (
    <div className="agent-context">
      <div className="ctx-donut">
        <svg
          width={DONUT.size}
          height={DONUT.size}
          viewBox={`0 0 ${DONUT.size} ${DONUT.size}`}
          role="img"
          aria-label="Context used of the full window"
        >
          <g transform={`rotate(-90 ${DONUT.size / 2} ${DONUT.size / 2})`}>
            <circle
              className="ctx-track"
              cx={DONUT.size / 2}
              cy={DONUT.size / 2}
              r={radius}
              fill="none"
              strokeWidth={DONUT.stroke}
            />
            {arcs.map((arc) => (
              <circle
                key={arc.id}
                className="ctx-arc"
                cx={DONUT.size / 2}
                cy={DONUT.size / 2}
                r={radius}
                fill="none"
                strokeLinecap={arc.round ? "round" : "butt"}
                strokeWidth={DONUT.stroke}
                style={{
                  stroke: CATEGORY_COLOR[arc.id],
                  strokeDasharray: `${drawn ? arc.dash : 0.01} ${circumference}`,
                  strokeDashoffset: -arc.offset,
                }}
              />
            ))}
          </g>
        </svg>
        <div className="ctx-center">
          <span className="ctx-total">{percent(usedShare)}</span>
          <span className="ctx-meta">
            {compact(analysis.totalTokens)} of {analysis.windowEstimated ? "~" : ""}
            {window} tokens
          </span>
        </div>
      </div>

      <ul className="ctx-legend">
        {categories.map((category) => (
          <li key={category.id} title={`${category.tokens.toLocaleString()} tokens`}>
            <span className="ctx-dot" style={{ background: CATEGORY_COLOR[category.id] }} />
            <span className="ctx-name">{category.label}</span>
            <span className="ctx-pct">{percent(category.tokens / analysis.windowTokens)}</span>
          </li>
        ))}
      </ul>

      {proposals}

      {graphs}

      {skills.length > 0 ? (
        <div className="ctx-skills">
          <button
            type="button"
            className="ctx-skills-toggle"
            aria-expanded={skillsOpen}
            onClick={() => setSkillsOpen(!skillsOpen)}
          >
            <Icon name={skillsOpen ? "chevronDown" : "chevron"} size={12} />
            Skills ({skills.length})
          </button>
          {skillsOpen ? (
            <table className="ctx-skill-table">
              <tbody>
                {skills.map((skill) => (
                  <tr key={`${skill.kind}:${skill.name}`}>
                    <td className="ctx-skill-name">{skill.name}</td>
                    <td className="ctx-skill-desc" title={skill.description}>
                      {skill.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : null}

      {memory}

      <footer className="ctx-dream">
        {note ? <span className="ctx-meta">{note}</span> : null}
        <button type="button" className="dream-button" disabled={dreaming || analysis.busy} onClick={onDream}>
          {dreaming ? "Dreaming…" : "Dream"}
        </button>
        <span className="ctx-meta">
          {last
            ? `Last dream ${shortAgo(last.at, now) === "now" ? "just now" : `${shortAgo(last.at, now)} ago`} · ${compact(last.beforeTokens)} to ${compact(last.afterTokens)} tokens`
            : "Never dreamed"}
        </span>
      </footer>
    </div>
  );
}

/** The analysis for one agent from the core, with the Dream action. Refreshes after a dream. */
export function AgentContext({ core, agent }: { core: Core; agent: string }) {
  const [analysis, setAnalysis] = useState<AgentAnalysis>();
  const [dreaming, setDreaming] = useState(false);
  const [note, setNote] = useState<string>();

  const load = useCallback(
    () =>
      core
        .call("agents/analysis", { name: agent })
        .then(setAnalysis)
        .catch((reason: Error) => setNote(reason.message)),
    [core, agent],
  );
  useEffect(() => {
    void load();
    // An accepted skill joins the profile, so the skills row reads again.
    return core.on("profiles/changed", (changed) => changed.agent === agent && void load());
  }, [core, agent, load]);

  const dream = () => {
    setDreaming(true);
    setNote(undefined);
    void core
      .call("agents/dream", { name: agent })
      .then((result: DreamResult) =>
        setNote(result.status === "dreamed" ? "Dreamed. Context pruned." : SKIPPED[result.reason]),
      )
      .catch((reason: Error) => setNote(reason.message))
      .finally(() => {
        setDreaming(false);
        void load();
      });
  };

  return (
    <ContextView
      analysis={analysis}
      dreaming={dreaming}
      note={note}
      onDream={dream}
      memory={<MemoryPanel core={core} agent={agent} />}
      graphs={<AgentGraphs core={core} agent={agent} />}
      proposals={<SkillProposals core={core} agent={agent} />}
    />
  );
}
