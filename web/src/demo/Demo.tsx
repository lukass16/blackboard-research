/**
 * The A-Lab demo: the workspace's chat, with the paper already attached and the answers prepared. Send the
 * draft and Blackboard reads the paper, cuts its claims, and lights each passage it used on the PDF.
 * Follow-up questions get short answers; anything else points to the workspace. The reader can disagree:
 * edit a claim, or click its highlight on the PDF, and their read shows in the cards and the graph.
 */

import { useReducedMotion } from "motion/react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Logo } from "../home/Logo";
import { Chevron, ToolRow } from "../workspace/chat-rows";
import { FileIcon } from "../workspace/FileIcon";
import {
  ANSWERS,
  DRAFT,
  type Intent,
  intentOf,
  type Lit,
  SUGGESTIONS,
  WORKSPACE_URL,
} from "./a-lab/conversation";
import { claimOf, claimTone, PAPER, passage, type Tone } from "./a-lab/paper";
import { ClaimEditor } from "./ClaimEdit";
import { Connectors } from "./Connectors";
import { useFollowBottom } from "./follow";
import { type Focus, PaperPane } from "./PaperPane";
import { OutputCard } from "./Reply";
import { type Editing, type Edits, EditsContext, saveRead, type YourReads } from "./yours";
import "./demo.css";

/** How long each tool line takes, so the highlights land one beat at a time. */
const STEP_MS = 700;

const AGENT = { "--agent-color": "var(--agent-neutral)" } as CSSProperties;

type Turn =
  | { id: number; who: "you"; text: string; paper: boolean }
  | { id: number; who: "agent"; intent: Intent; shown: number };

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

/** Every passage the chat has lit so far, in its latest tone, and the newest one with the beat that lit it. */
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
    if (turn.shown >= doneAt(turn.intent)) add(`${turn.id}:done`, answer.lit);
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
  const asked = new Set(turns.flatMap((turn) => (turn.who === "agent" ? [turn.intent] : [])));
  const marked = turns.some((turn) => turn.who === "agent" && turn.intent === "mark" && turn.shown > 0);
  const { lit, newest } = useMemo(() => litSoFar(turns), [turns]);

  // The working answer moves on one tool line at a time.
  useEffect(() => {
    if (!working || last?.who !== "agent") return;
    const timer = setTimeout(
      () =>
        setTurns((current) =>
          current.map((turn) =>
            turn.id === last.id && turn.who === "agent" ? { ...turn, shown: turn.shown + 1 } : turn,
          ),
        ),
      last.shown === 0 ? STEP_MS / 2 : STEP_MS,
    );
    return () => clearTimeout(timer);
  }, [working, last]);

  // The PDF follows the newest passage lit, once per beat.
  const beat = newest ? `${newest.beat}:${newest.passage}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: a beat moves the PDF once
  useEffect(() => {
    if (newest) setFocus({ passage: newest.passage, nonce: Date.now() });
  }, [beat]);

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const { follow } = useFollowBottom(scroller, content);

  const send = (text: string) => {
    if (working || !text.trim()) return;
    const intent = intentOf(text, read);
    const id = turns.length;
    setTurns((current) => [
      ...current,
      { id, who: "you", text: text.trim(), paper: !read },
      { id: id + 1, who: "agent", intent, shown: reduced ? doneAt(intent) : 0 },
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
      <div className="app bb-demo" data-view={view} style={{ "--grain": grain } as CSSProperties}>
        <div className="shell bb-shell">
          <Sidebar />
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
                  <button type="button" className="bb-pane-button" onClick={restart} disabled={!turns.length}>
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
        </div>
        <Connectors />
      </div>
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

function Sidebar() {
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
  const steps = answer.steps.slice(0, done ? undefined : turn.shown);
  const seconds = Math.max(1, Math.round((answer.steps.length * STEP_MS + STEP_MS / 2) / 1000));
  const rows = steps.map((step) => (
    <ToolRow key={step.label} label={step.label} body="" open={false} onToggle={() => {}} />
  ));
  return (
    <article className="channel-msg" style={AGENT}>
      <header className="channel-who">
        <span className="channel-dot" aria-hidden="true" />
        <span className="channel-name">Blackboard</span>
      </header>
      <div className="channel-body">
        {done ? (
          <>
            <div className="channel-prose">
              <div className="chat-md">
                <p>{answer.text}</p>
              </div>
            </div>
            {answer.card ? (
              <OutputCard card={answer.card} uid={`t${turn.id}`} marked={marked} onShow={onShow} />
            ) : null}
            {answer.steps.length ? (
              <div className="channel-actions">
                <button
                  type="button"
                  className="channel-actions-chip"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                >
                  <span className="channel-actions-label">Worked {seconds}s</span>
                  <Chevron open={open} />
                </button>
                {open ? rows : null}
              </div>
            ) : null}
          </>
        ) : (
          <>
            {rows}
            <p className="channel-working">
              <span className="activity-spinner" aria-hidden="true" />
              {turn.shown === 0 ? "Thinking" : (answer.steps[turn.shown]?.label ?? "Writing")}
            </p>
          </>
        )}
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
  suggestions: { intent: Intent; label: string }[];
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
