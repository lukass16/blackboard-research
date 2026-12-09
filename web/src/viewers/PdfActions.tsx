import type { PdfConversion } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";
import { PaneControls } from "../shell/pane-slot";

// The platform's converter makes the artefact (core `pdfs/convert`); the core saves it next to the PDF.
// The control follows the job until the artefact is on disk.
const POLL_MS = 5000;

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What the header says about a conversion: progress while it runs, a short reason when it stopped. */
export function conversionText({ state, error, artefact }: PdfConversion): {
  working: boolean;
  text?: string;
} {
  if (artefact) return { working: false };
  if (state === "queued") return { working: true, text: "Queued…" };
  // `ready` before the artefact is saved: the next question brings it down.
  if (state === "converting" || state === "ready") return { working: true, text: "Converting…" };
  if (state === "no_pdf") return { working: false, text: "No PDF found" };
  if (state === "over_cap") return { working: false, text: "Monthly budget used" };
  if (state === "failed")
    return {
      working: false,
      text: error?.startsWith("not_configured") ? "No conversion model set up" : "Conversion failed",
    };
  return { working: false };
}

/** "Convert to artefact" for one PDF in the viewer header; then its progress; then "See artefact". */
export function ConvertToArtefact({
  core,
  path,
  asked = 0,
  onOpenArtefact,
}: {
  core: Core;
  path: string;
  /** Bumped when a conversion was started elsewhere (the tab menu): the control asks where it stands. */
  asked?: number;
  onOpenArtefact: (path: string) => void;
}) {
  const [job, setJob] = useState<PdfConversion>({});
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const status = conversionText(job);

  // A PDF converted before (or converting since an earlier session) shows where it stands as it opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a conversion started elsewhere is a trigger too
  useEffect(() => {
    core.call("pdfs/conversion", { path }).then(setJob, () => {});
  }, [core, path, asked]);

  async function convert() {
    setStarting(true);
    setProblem(undefined);
    await core.call("pdfs/convert", { path }).then(setJob, (error) => setProblem(messageOf(error)));
    setStarting(false);
  }

  // A running conversion is followed until its artefact is saved.
  useEffect(() => {
    if (!status.working) return;
    const timer = setInterval(
      () =>
        core.call("pdfs/conversion", { path }).then(setJob, (error) => {
          setJob({});
          setProblem(messageOf(error));
        }),
      POLL_MS,
    );
    return () => clearInterval(timer);
  }, [core, path, status.working]);

  const reason = problem ?? status.text;
  if (job.artefact) {
    const artefact = job.artefact;
    return (
      <button type="button" onClick={() => onOpenArtefact(artefact)}>
        See artefact
      </button>
    );
  }
  if (starting || status.working)
    return <span className="pdf-action-status">{starting ? "Starting…" : status.text}</span>;
  return (
    <>
      {reason ? (
        <span className="pdf-action-problem" title={reason}>
          {reason}
        </span>
      ) : null}
      <button type="button" onClick={() => void convert()}>
        Convert to artefact
      </button>
    </>
  );
}

/** The PDF's artefact actions, last in the viewer header after zoom: Convert, and what a menu action said. */
export function PdfActions({
  core,
  path,
  note,
  asked,
  onOpenArtefact,
}: {
  core: Core;
  path: string;
  note?: string;
  asked?: number;
  onOpenArtefact: (path: string) => void;
}) {
  return (
    <PaneControls>
      <span className="pdf-actions">
        {note ? (
          <span className="pdf-action-problem" title={note}>
            {note}
          </span>
        ) : null}
        <ConvertToArtefact core={core} path={path} asked={asked} onOpenArtefact={onOpenArtefact} />
      </span>
    </PaneControls>
  );
}
