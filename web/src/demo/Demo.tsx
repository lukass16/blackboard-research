/**
 * The A-Lab demo: the workspace's chat, with the paper already attached and the answers prepared. Send the
 * draft and Blackboard reads the paper, cuts its claims, and lights each passage it used on the PDF.
 * Follow-up questions get short answers; anything else points to the workspace. The reader can disagree:
 * edit a claim, or click its highlight on the PDF, and their read shows in the cards and the graph.
 */

import { AnimatePresence, useReducedMotion } from "motion/react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Logo } from "../home/Logo";
import { Chevron, ToolRow } from "../workspace/chat-rows";
import { FileIcon } from "../workspace/FileIcon";
import {
  ANSWERS,
  type Ask,
  clock,
  DRAFT,
  type Intent,
  intentOf,
  type Lit,
  revealed,
  SPEED,
  SUGGESTIONS,
  THINK_MS,
  WORKSPACE_URL,
  workedMs,
} from "./a-lab/conversation";
import { CLAIMS, PAPERS } from "./a-lab/knowledge";
import { claimOf, claimTone, PAPER, passage, type Tone } from "./a-lab/paper";
import { ClaimEditor } from "./ClaimEdit";
import { Connectors } from "./Connectors";
import { useFollowBottom } from "./follow";
import { KnowledgeCard } from "./KnowledgeCard";
import { GraphOpenContext, LibraryWindow } from "./LibraryWindow";
import { type Focus, PaperPane } from "./PaperPane";
import { OutputCard } from "./Reply";
import { type Editing, type Edits, EditsContext, saveRead, type YourReads } from "./yours";
import "./demo.css";
import "./knowledge-window.css";

const AGENT = { "--agent-color": "var(--agent-neutral)" } as CSSProperties;

type Turn =
  | { id: number; who: "you"; text: string; paper: boolean }
  | { id: number; who: "agent"; intent: Intent; shown: number; started: number };

const doneAt = (intent: Intent) => ANSWERS[intent].steps.length + 1;

/** A speckled alpha texture, so highlights and lines read as chalk rather than flat fills. */
function grainUrl() {
  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return "";
  const image = context.createImageData(size, size);
  let seed = 7;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    const noise = seed / 4294967296;
    image.data[i] = 255;
    image.data[i + 1] = 255;
    image.data[i + 2] = 255;
    image.data[i + 3] = noise < 0.12 ? 40 : 170 + noise * 85;
  }
  context.putImageData(image, 0, 0);
  return `url(${canvas.toDataURL()})`;
}

/** Every passage the chat has lit so far, in its latest tone, and the newest one with the beat that lit it. A step lights its passages as it starts. */
function litSoFar(turns: Turn[]) {
  const lit = new Map<string, Tone>();
  let newest: { passage: string; beat: string } | undefined;
  const add = (beat: string, items: Lit[] = []) => {
    for (const item of items) {
      lit.set(item.passage, item.tone);
      newest = { passage: item.passage, beat };
    }
  };
  for (const turn of turns) {
    if (turn.who !== "agent") continue;
    const answer = ANSWERS[turn.intent];
    answer.steps.slice(0, turn.shown).forEach((step, index) => {
      add(`${turn.id}:${index}`, step.lit);
    });
  }
  return { lit, newest };
}

const narrow = () => window.matchMedia("(max-width: 760px)").matches;

export function Demo() {
  const reduced = useReducedMotion() ?? false;
  const grain = useMemo(grainUrl, []);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState(DRAFT);
  const [focus, setFocus] = useState<Focus>();
  const [view, setView] = useState<"chat" | "paper">("chat");
  const [reads, setReads] = useState<YourReads>({});
  const [editing, setEditing] = useState<Editing>();
  const [pickedAt, setPickedAt] = useState<string>();
  const [graph, setGraph] = useState<{ node?: string; run: number; origin: string }>();
  const edits = useMemo<Edits>(
    () => ({
      reads,
      editing,
      edit: setEditing,
      save: (claim, original, text, note) =>
        setReads((current) => saveRead(current, claim, original, text, note)),
    }),
    [reads, editing],
  );

  useEffect(() => {
    document.title = "Demo · Blackboard";
  }, []);

  const last = turns.at(-1);
  const working = last?.who === "agent" && last.shown < doneAt(last.intent);
  const read = turns.some((turn) => turn.who === "agent");
  const asked = new Set<Ask>(turns.flatMap((turn) => (turn.who === "agent" ? [turn.intent] : [])));
  const marked = turns.some((turn) => turn.who === "agent" && turn.intent === "mark" && turn.shown > 0);
  const { lit, newest } = useMemo(() => litSoFar(turns), [turns]);
  const library = turns.some((turn) => turn.who === "agent" && turn.intent === "read" && turn.shown > 4);

  // The working answer moves on one step at a time: `shown` steps have started, the last of them is running.
  useEffect(() => {
    if (!working || last?.who !== "agent") return;
    const timer = setTimeout(
      () =>
        setTurns((current) =>
          current.map((turn) =>
            turn.id === last.id && turn.who === "agent" ? { ...turn, shown: turn.shown + 1 } : turn,
          ),
        ),
      last.shown === 0 ? THINK_MS : ANSWERS[last.intent].steps[last.shown - 1].ms,
    );
    return () => clearTimeout(timer);
  }, [working, last]);

  // The running step links what it just made to the passage it came from.
  const running = working && last?.who === "agent" && last.shown > 0 ? last : undefined;
  const step = running ? ANSWERS[running.intent].steps[running.shown - 1] : undefined;
  const stepAt = step?.at ?? step?.lit?.at(-1)?.passage;
  const live =
    running && step && stepAt
      ? {
          id: `t${running.id}-${step.point ?? "working"}`,
          passage: stepAt,
          tone: step.lit?.find((item) => item.passage === stepAt)?.tone ?? lit.get(stepAt) ?? "claim",
        }
      : undefined;

  // The PDF follows the newest passage lit, once per beat.
  const beat = newest ? `${newest.beat}:${newest.passage}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: a beat moves the PDF once
  useEffect(() => {
    if (newest) setFocus({ passage: newest.passage, nonce: Date.now() });
  }, [beat]);

  // The read builds the graph with its claims: when it finishes, the window opens on its own, once.
  const readDone = turns.find(
    (turn) => turn.who === "agent" && turn.intent === "read" && turn.shown >= doneAt("read"),
  )?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a finished read opens the window once
  useEffect(() => {
    if (readDone !== undefined) openGraph();
  }, [readDone]);

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { follow } = useFollowBottom(scroller, content);

  // The window grows out of the graph card in the reply, or out of the sidebar's library.
  const openGraph = useMemo(
    () => (node?: string) => {
      const cards = document.querySelectorAll(".bb-graph-card");
      const from = (
        cards[cards.length - 1] ?? document.querySelector(".bb-library")
      )?.getBoundingClientRect();
      const frame = document.querySelector(".bb-window-slot")?.getBoundingClientRect();
      const origin =
        from && frame
          ? `${from.left + from.width / 2 - frame.left}px ${from.top + from.height / 2 - frame.top}px`
          : "50% 50%";
      setGraph({ node, run: Date.now(), origin });
    },
    [],
  );

  const send = (text: string) => {
    if (working || !text.trim()) return;
    const intent = intentOf(text, read);
    if (intent === "graph") {
      setDraft("");
      openGraph();
      return;
    }
    const id = turns.length;
    setTurns((current) => [
      ...current,
      { id, who: "you", text: text.trim(), paper: !read },
      { id: id + 1, who: "agent", intent, shown: reduced ? doneAt(intent) : 0, started: Date.now() },
    ]);
    setDraft("");
    follow();
  };

  const show = (passage: string) => {
    setFocus({ passage, nonce: Date.now() });
    if (narrow()) setView("paper");
  };

  const restart = () => {
    setTurns([]);
    setDraft(DRAFT);
    setFocus(undefined);
    setView("chat");
    setReads({});
    setEditing(undefined);
    setGraph(undefined);
  };

  const picked = editing?.where === "paper" ? editing : undefined;
  const pickedPassage = picked ? pickedAt : undefined;
  const pickedClaim = pickedPassage ? claimOf(pickedPassage) : undefined;
  const pick = (passageId: string) => {
    const claim = claimOf(passageId);
    if (!claim) return;
    setPickedAt(passageId);
    setEditing({ claim: claim.id, where: "paper" });
  };

  const suggestions =
    read && !working ? SUGGESTIONS.filter((item) => !asked.has(item.intent)).slice(0, 3) : [];

  return (
    <EditsContext value={edits}>
      <GraphOpenContext value={openGraph}>
        <div className="app bb-demo" data-view={view} style={{ "--grain": grain } as CSSProperties}>
          <div className="shell bb-shell">
            <Sidebar library={library} onLibrary={readDone !== undefined ? () => openGraph() : undefined} />
            <div className="main-slot">
              <section className="pane" aria-label="Channel">
                <header className="pane-toolbar">
                  <a className="projects-home bb-narrow-only" href="/" aria-label="Back">
                    <BackIcon />
                  </a>
                  <span className="pane-title">Channel</span>
                  <span className="pane-status">demo</span>
                  <div className="pane-actions">
                    <button
                      type="button"
                      className="bb-pane-button bb-narrow-only"
                      onClick={() => setView("paper")}
                    >
                      Paper
                    </button>
                    <button
                      type="button"
                      className="bb-pane-button"
                      onClick={restart}
                      disabled={!turns.length}
                    >
                      Start over
                    </button>
                  </div>
                </header>
                <div className="pane-body">
                  <div className="pane-host">
                    <section className="chat-column">
                      <div className="chat-body">
                        <div className="chat-view channel-chat" ref={scroller} data-channel-scroll>
                          <div className="chat-view-inner" ref={content}>
                            {turns.length === 0 ? (
                              <div className="chat-empty">
                                <Logo size={44} wordmark />
                                <p>
                                  Send the paper. Blackboard reads it, cuts its claims, and checks each one.
                                </p>
                              </div>
                            ) : null}
                            <div className="channel-log">
                              {turns.map((turn) =>
                                turn.who === "you" ? (
                                  <UserTurn key={turn.id} text={turn.text} paper={turn.paper} />
                                ) : (
                                  <AgentTurn key={turn.id} turn={turn} marked={marked} onShow={show} />
                                ),
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                      <Composer
                        draft={draft}
                        paper={!read}
                        working={working}
                        suggestions={suggestions}
                        onDraft={setDraft}
                        onSend={send}
                      />
                    </section>
                  </div>
                </div>
              </section>
            </div>
            <div className="workspace">
              <section className="pane" aria-label="Paper">
                <header className="pane-toolbar">
                  <span className="pane-title">Artefacts</span>
                  <span className="bb-paper-tab" title={PAPER.title}>
                    <FileIcon kind="pdf" />
                    {PAPER.file}
                  </span>
                  <div className="pane-actions">
                    <button
                      type="button"
                      className="bb-pane-button bb-narrow-only"
                      onClick={() => setView("chat")}
                    >
                      Chat
                    </button>
                  </div>
                </header>
                <div className="pane-body">
                  <PaperPane lit={lit} focus={focus} yours={new Set(Object.keys(reads))} onPick={pick}>
                    {pickedClaim && pickedPassage ? (
                      <div
                        className={`bb-pick tone-${claimTone(pickedClaim)}`}
                        role="dialog"
                        aria-label="Your read"
                      >
                        <header className="bb-pick-head">
                          <span className="bb-claim-id">{pickedClaim.id.toUpperCase()}</span>
                          <span className="bb-pick-where">{passage(pickedPassage).label}</span>
                          <span className="bb-badge">
                            {claimTone(pickedClaim) === "fail" ? "Fail" : "Partial"}
                          </span>
                        </header>
                        <ClaimEditor
                          key={pickedClaim.id}
                          claim={pickedClaim}
                          onDone={() => setEditing(undefined)}
                        />
                      </div>
                    ) : null}
                  </PaperPane>
                </div>
              </section>
            </div>
            <div className="bb-window-slot">
              <AnimatePresence>
                {graph ? (
                  <LibraryWindow
                    key={graph.run}
                    run={graph.run}
                    initial={graph.node}
                    origin={graph.origin}
                    reduced={reduced}
                    onShowPassage={(passage) => {
                      setGraph(undefined);
                      show(passage);
                    }}
                    onClose={() => setGraph(undefined)}
                  />
                ) : null}
              </AnimatePresence>
            </div>
          </div>
          <Connectors live={live} />
        </div>
      </GraphOpenContext>
    </EditsContext>
  );
}

function BackIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M10 4 6 8l4 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The lab library, beside the thread. A-Lab's claims join it once Blackboard has cut them. */
function Sidebar({ library, onLibrary }: { library: boolean; onLibrary?: () => void }) {
  const before = CLAIMS.filter((row) => row.meta.arrives !== "alab").length;
  const papers = PAPERS.filter((row) => library || row.meta.arrives !== "alab").length;
  return (
    <div className="sidebar-slot">
      <div className="sidebar">
        <section className="pane" aria-label="Threads">
          <header className="pane-toolbar">
            <a className="projects-home" href="/">
              <BackIcon />
              Back
            </a>
          </header>
          <div className="pane-body">
            <div className="sidebar-pane">
              <div className="sidebar-section-head">
                <span className="section-toggle">Threads</span>
              </div>
              <p className="sidebar-empty">The A-Lab paper, from Nature 2023.</p>
              <div className="sidebar-section-head">
                <span className="section-toggle">Knowledge</span>
              </div>
              <button
                type="button"
                className={`bb-library${library ? " is-grown" : ""}`}
                disabled={!onLibrary}
                onClick={onLibrary}
                title={onLibrary ? "Open the full graph" : undefined}
              >
                <span className="bb-library-name">Lab library</span>
                <span className="bb-library-count">
                  {papers} papers · {library ? CLAIMS.length : before} claims
                </span>
                {library ? (
                  <span className="bb-library-new">+{CLAIMS.length - before} from A-Lab</span>
                ) : null}
              </button>
            </div>
          </div>
        </section>
        <a className="bb-workspace-cta" href={WORKSPACE_URL}>
          <span>Workspace</span>
          <small>Send your own paper</small>
        </a>
      </div>
    </div>
  );
}

/** Links in a line become anchors, so the DOI opens the paper. */
function Linked({ text }: { text: string }) {
  return text.split(/(https?:\/\/\S+)/).map((part, index) =>
    /^https?:\/\//.test(part) ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed line
      <a key={index} className="chat-link" href={part} target="_blank" rel="noreferrer">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

function UserTurn({ text, paper }: { text: string; paper: boolean }) {
  return (
    <div className="channel-outgoing">
      <div className="channel-user">
        {paper ? (
          <div className="bb-attached">
            <FileIcon kind="pdf" />
            {PAPER.file} · {PAPER.pages} pages
          </div>
        ) : null}
        <div className="channel-prose">
          <div className="chat-md">
            <p>
              <Linked text={text} />
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Ticks while `on`, so the run's clock moves. */
function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

const minutes = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

function AgentTurn({
  turn,
  marked,
  onShow,
}: {
  turn: Extract<Turn, { who: "agent" }>;
  marked: boolean;
  onShow: (passage: string) => void;
}) {
  const answer = ANSWERS[turn.intent];
  const done = turn.shown >= doneAt(turn.intent);
  const [open, setOpen] = useState(false);
  const now = useNow(!done);
  const uid = `t${turn.id}`;
  const worked = workedMs(answer);
  const rows = (steps: typeof answer.steps) =>
    steps.map((step) => (
      <ToolRow key={step.label} label={step.label} body="" open={false} onToggle={() => {}} />
    ));
  // The claims card builds up as the run cuts and checks. Other cards come with the answer.
  const progress = done ? undefined : revealed(answer, turn.shown, false);
  const card =
    answer.card && (done || (answer.card === "claims" && progress?.has("c1"))) ? (
      <OutputCard
        key="card"
        card={answer.card}
        uid={uid}
        marked={marked}
        progress={progress}
        onShow={onShow}
      />
    ) : null;
  return (
    <article className="channel-msg" style={AGENT}>
      <header className="channel-who">
        <span className="channel-dot" aria-hidden="true" />
        <span className="channel-name">Blackboard</span>
      </header>
      <div className="channel-body">
        {[
          done ? (
            <div key="prose" className="channel-prose">
              <div className="chat-md">
                <p>{answer.text}</p>
              </div>
            </div>
          ) : (
            <div key="steps" className="bb-run">
              {rows(answer.steps.slice(0, Math.max(0, turn.shown - 1)))}
              <p className="channel-working" data-src={`${uid}-working`}>
                <span className="activity-spinner" aria-hidden="true" />
                <span className="bb-working-label">
                  {turn.shown === 0 ? "Thinking" : answer.steps[turn.shown - 1].label}
                </span>
                <span className="bb-clock" title={`Shown ${SPEED} times faster than it ran`}>
                  {minutes(Math.min(worked, (now - turn.started) * SPEED))} · {SPEED}×
                </span>
              </p>
            </div>
          ),
          card,
          done && turn.intent === "read" ? <KnowledgeCard key="graph" uid={uid} /> : null,
          done && answer.steps.length ? (
            <div key="worked" className="channel-actions">
              <button
                type="button"
                className="channel-actions-chip"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                <span className="channel-actions-label">
                  Worked {clock(worked)} · shown at {SPEED}×
                </span>
                <Chevron open={open} />
              </button>
              {open ? rows(answer.steps) : null}
            </div>
          ) : null,
        ]}
      </div>
    </article>
  );
}

function Composer({
  draft,
  paper,
  working,
  suggestions,
  onDraft,
  onSend,
}: {
  draft: string;
  paper: boolean;
  working: boolean;
  suggestions: { intent: Ask; label: string }[];
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [draft]);
  return (
    <div className="composer bb-composer" data-mode="agent">
      {suggestions.length ? (
        <div className="bb-suggestions">
          {suggestions.map((item) => (
            <button
              key={item.intent}
              type="button"
              className="bb-suggestion"
              onClick={() => onSend(item.label)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="composer-box">
        {paper ? (
          <div className="composer-files">
            <span className="file-chip" title={PAPER.title}>
              <FileIcon kind="pdf" />
              <span className="file-chip-name">{PAPER.file}</span>
              <span className="file-chip-size">{PAPER.pages} pages</span>
            </span>
          </div>
        ) : null}
        <textarea
          ref={input}
          rows={1}
          value={draft}
          placeholder={working ? "Blackboard is working" : "Message Blackboard"}
          aria-label="Message"
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onSend(draft);
            }
          }}
        />
        <button
          type="button"
          className="send"
          aria-label="Send"
          disabled={working || !draft.trim()}
          onClick={() => onSend(draft)}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path
              d="M7 12V2M2.5 6.5 7 2l4.5 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      <div className="composer-status">
        <div className="composer-controls">
          <span className="bb-demo-note">Prepared answers about this paper</span>
        </div>
      </div>
    </div>
  );
}
