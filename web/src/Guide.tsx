import { useEffect, useState } from "react";
import type { Core } from "./core";
import { Logo } from "./home/Logo";
import { SetupPanel } from "./home/Setup";
import { ThemeChoice } from "./home/ThemeChoice";
import { useTools } from "./home/Tools";
import { loadPrefs, savePrefs } from "./settings/prefs";

type Step = { title: string; body: string; tools?: boolean };

// The welcome steps, in order. The desktop app adds one more: optional agent CLIs.
const STEPS: Step[] = [
  {
    title: "One channel",
    body: "The column is the project channel. Type in the box and press Enter. A line with no @ goes to the coordinator.",
  },
  {
    title: "Agents on the left",
    body: "The left sidebar lists the agents and this channel's threads. It is open when you arrive. Settings sits at the bottom.",
  },
  {
    title: "Address a member",
    body: "Start a line with @ to mention someone. Each member's messages carry their name, role, and harness, in their color.",
  },
  {
    title: "Settings live bottom left",
    body: "Settings holds the theme, agents, and an Experimental switch for unfinished views. You can reopen this guide from General.",
  },
];

/** A short welcome shown on first open. Skipping or finishing both dismiss it for good. */
export function Guide({ onDismiss, core }: { onDismiss: () => void; core?: Core }) {
  const tools = useTools(core);
  const [step, setStep] = useState(0);
  // A new user picks Light or Dark before the first step.
  const [choosingTheme, setChoosingTheme] = useState(() => !loadPrefs().themeChosen);
  // The browser has no install/login bridge. The desktop app does.
  const steps = window.lilac?.tools
    ? [
        ...STEPS,
        {
          title: "One agent",
          body: "The base agent is Blackboard through OpenRouter. Set the key in Settings. Nothing here stores a key in the project. You can skip this.",
          tools: true,
        },
      ]
    : STEPS;
  const current = steps[step];
  const last = step === steps.length - 1;

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onDismiss();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onDismiss]);

  if (choosingTheme)
    return (
      <ThemeChoice
        onChoose={(theme) => {
          savePrefs({ ...loadPrefs(), theme, themeChosen: true });
          setChoosingTheme(false);
        }}
      />
    );

  return (
    <div className="guide-backdrop">
      <div
        className={current?.tools ? "guide guide-tools" : "guide"}
        role="dialog"
        aria-modal="true"
        aria-label="Welcome to Blackboard"
      >
        <Logo size={40} wordmark />
        <p className="guide-step">
          Welcome to Blackboard · {step + 1} of {steps.length}
        </p>
        <h2>{current?.title}</h2>
        {current?.body ? <p className="guide-body">{current.body}</p> : null}
        {current?.tools ? <SetupPanel core={core} tools={tools} /> : null}
        <div className="guide-actions">
          {last ? null : (
            <button type="button" className="quiet" onClick={onDismiss}>
              Skip
            </button>
          )}
          <span className="spacer" />
          {step > 0 ? (
            <button type="button" onClick={() => setStep(step - 1)}>
              Back
            </button>
          ) : null}
          <button type="button" onClick={last ? onDismiss : () => setStep(step + 1)}>
            {last ? "Got it" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
