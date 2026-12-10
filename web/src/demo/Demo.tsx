/**
 * The A-Lab demo: a lab sends Blackboard a paper, reads one reply, marks it, sees how its claims connect,
 * and opens the library. Each step is one click; the same click again replays it.
 * Keys: → next, ← back, Space replay, Esc closes the library, 0 starts over.
 */

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import chalk from "../brand/blackboard-chalk.png";
import wordmark from "../brand/blackboard-wordmark.png";
import { CLAIMS } from "./a-lab/knowledge";
import { HEADLINE, PAPER } from "./a-lab/paper";
import { ANALYZE, CONNECT, S } from "./a-lab/script";
import { Connectors } from "./Connectors";
import { ClockProvider, useCue } from "./clock";
import { Flight } from "./Flight";
import type { Lens } from "./graph-layout";
import { KnowledgeWindow } from "./KnowledgeWindow";
import { type Action, type Demo as DemoState, reduce, START, STATES, stateFromSearch } from "./machine";
import { PaperPane } from "./PaperPane";
import { Reply, UserMessage } from "./Reply";
import "./demo.css";

const STEP_LABEL = ["Ready", "Analyze", "Mark", "Connect", "Library", "Regroup"];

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

function initial(): DemoState {
  const state = stateFromSearch(window.location.search);
  return { ...START, state, knowledge: state >= S.knowledge };
}

export function Demo() {
  const [demo, dispatch] = useReducer(reduce, undefined, initial);
  const reduced = useReducedMotion() ?? false;
  const grain = useMemo(grainUrl, []);
  const [flash, setFlash] = useState<{ passage: string; nonce: number }>();
  const [lensPick, setLensPick] = useState<{ lens: Lens; state: number }>();
  const [selected, setSelected] = useState<string>();
  const [origin, setOrigin] = useState("50% 50%");

  const lens: Lens =
    lensPick && lensPick.state === demo.state
      ? lensPick.lens
      : demo.state >= S.regroup
        ? "methods"
        : "papers";

  useEffect(() => {
    document.title = "Blackboard · A-Lab";
  }, []);

  // The window grows out of the small graph in the reply, or out of the sidebar toggle.
  const send = (action: Action) => {
    const opening = reduce(demo, action).knowledge && !demo.knowledge;
    if (opening) {
      const from =
        document.querySelector('[data-anchor="mini"]')?.getBoundingClientRect() ??
        document.querySelector("[data-knowledge-toggle]")?.getBoundingClientRect();
      const frame = document.querySelector(".bb-stage")?.getBoundingClientRect();
      if (from && frame) {
        setOrigin(`${from.left + from.width / 2 - frame.left}px ${from.top + from.height / 2 - frame.top}px`);
      }
    }
    dispatch(action);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea")) return;
      if (event.key === "ArrowRight") send({ type: "next" });
      else if (event.key === "ArrowLeft") send({ type: "back" });
      else if (event.key === " ") {
        event.preventDefault();
        send({ type: "replay" });
      } else if (event.key === "Escape") {
        if (selected) setSelected(undefined);
        else if (demo.knowledge) send({ type: "toggleKnowledge" });
      } else if (event.key === "0") send({ type: "reset" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div
      className="bb-demo"
      style={{ "--grain": grain } as React.CSSProperties}
      data-state={STATES[demo.state]}
    >
      <ClockProvider demo={demo} reduced={reduced}>
        <Sidebar demo={demo} onKnowledge={() => send({ type: "toggleKnowledge" })} />
        <div className="bb-stage">
          <Channel demo={demo} send={send} />
          <PaperPane flash={flash} />
          <AnimatePresence>
            {demo.knowledge ? (
              <KnowledgeWindow
                key="window"
                state={demo.state}
                lens={lens}
                origin={origin}
                selected={selected}
                onSelect={setSelected}
                onClose={() => send({ type: "toggleKnowledge" })}
                onLens={(next) => {
                  if (next === "methods" && demo.state === S.knowledge) send({ type: "next" });
                  else setLensPick({ lens: next, state: demo.state });
                }}
                onShowPassage={(passage) => {
                  send({ type: "toggleKnowledge" });
                  setSelected(undefined);
                  setFlash({ passage, nonce: Date.now() });
                }}
              />
            ) : null}
          </AnimatePresence>
        </div>
        <Connectors hidden={demo.knowledge} />
        <Flight
          key={`headline-${demo.run}`}
          state={S.analyze}
          at={ANALYZE.flight}
          from='[data-passage="headline"]'
          to='[data-anchor="headline-card"]'
          className="bb-flight-quote"
        >
          “{HEADLINE.text}”
        </Flight>
        {(["c1", "c2"] as const).map((id) => (
          <Flight
            key={`${id}-${demo.run}`}
            state={S.connect}
            at={CONNECT.fly + (id === "c2" ? 120 : 0)}
            from={`[data-anchor="card-${id}"]`}
            to={`[data-mini-slot="${id}"]`}
            className="bb-flight-claim"
            duration={0.7}
          >
            {id.toUpperCase()}
          </Flight>
        ))}
      </ClockProvider>
    </div>
  );
}

function Sidebar({ demo, onKnowledge }: { demo: DemoState; onKnowledge: () => void }) {
  const invite = useCue(S.connect, CONNECT.knowledge) === "live" && demo.state === S.connect;
  return (
    <nav className="bb-sidebar" aria-label="Blackboard">
      <img src={wordmark} alt="Blackboard" className="bb-wordmark" />
      <div className="bb-side-group">
        <h4>Agents</h4>
        <div className="bb-side-item">
          <img src={chalk} alt="" className="bb-side-icon" />
          Blackboard
          <span className="bb-live" />
        </div>
      </div>
      <div className="bb-side-group">
        <h4>Threads</h4>
        <div className={`bb-side-item${demo.knowledge ? "" : " is-on"}`}>A-Lab paper</div>
      </div>
      <button
        type="button"
        data-knowledge-toggle
        className={`bb-knowledge-toggle${demo.knowledge ? " is-on" : ""}${invite ? " is-breathing" : ""}`}
        onClick={onKnowledge}
        aria-pressed={demo.knowledge}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="5" cy="6" r="2.2" />
          <circle cx="15" cy="5" r="2.2" />
          <circle cx="10" cy="15" r="2.2" />
          <path d="M6.8 7.2 8.9 13M13.4 6.6 11 13.2M7.2 5.8l5.6-.6" />
        </svg>
        <span>
          Knowledge
          <small>Lab library · {CLAIMS.length} claims</small>
        </span>
      </button>
    </nav>
  );
}

function Channel({ demo, send }: { demo: DemoState; send: (action: Action) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  // New content scrolls into view as the reply streams.
  useEffect(() => {
    const box = scroller.current;
    const inner = content.current;
    if (!box || !inner) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      const step = () => {
        const target = box.scrollHeight - box.clientHeight;
        const gap = target - box.scrollTop;
        if (Math.abs(gap) < 1) return;
        box.scrollTop += gap * 0.14;
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    const observer = new ResizeObserver(follow);
    observer.observe(inner);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <main className="bb-channel">
      <header className="bb-channel-head">
        <div>
          <h1>A-Lab paper</h1>
          <p>With Blackboard</p>
        </div>
        <ol className="bb-steps" aria-label="Demo steps">
          {STEP_LABEL.map((label, index) => (
            <li key={label}>
              <button
                type="button"
                className={`bb-step-dot${index === demo.state ? " is-on" : index < demo.state ? " is-past" : ""}`}
                aria-label={label}
                onClick={() => send({ type: "go", state: index })}
              />
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="bb-icon-button"
          aria-label="Replay this step"
          onClick={() => send({ type: "replay" })}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.2 8a4.8 4.8 0 1 0 1.4-3.4M3 2.6v2.6h2.6" />
          </svg>
        </button>
      </header>
      <div className="bb-channel-scroll" ref={scroller} data-channel-scroll>
        <div className="bb-channel-content" ref={content}>
          {demo.state === S.ready ? <Empty /> : null}
          <UserMessage />
          <Reply
            state={demo.state}
            onAccept={() => send(demo.state === S.lab ? { type: "replay" } : { type: "go", state: S.lab })}
            onConnect={() =>
              send(demo.state === S.connect ? { type: "replay" } : { type: "go", state: S.connect })
            }
          />
        </div>
      </div>
      <Composer
        ready={demo.state === S.ready}
        onSend={() => demo.state === S.ready && send({ type: "go", state: S.analyze })}
      />
    </main>
  );
}

function Empty() {
  return (
    <motion.div
      className="bb-empty"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.6 }}
    >
      <img src={chalk} alt="" />
      <p>
        Send a paper. Blackboard reads it, cuts its claims, and checks each one against what your lab knows.
      </p>
    </motion.div>
  );
}

function Composer({ ready, onSend }: { ready: boolean; onSend: () => void }) {
  return (
    <form
      className="bb-composer"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      {ready ? (
        <div className="bb-draft">
          <p>
            Read this paper. What can we rely on?{" "}
            <span className="bb-draft-link">{PAPER.doi.replace("https://", "")}</span>
          </p>
          <span className="bb-file">
            <span className="bb-file-icon">PDF</span>
            {PAPER.file} · {PAPER.pages} pages
          </span>
        </div>
      ) : (
        <p className="bb-placeholder">Ask about this paper</p>
      )}
      <button type="submit" className={`bb-send${ready ? " is-breathing" : ""}`} aria-label="Send">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
        </svg>
      </button>
    </form>
  );
}
