/**
 * Chat first. Enter on the seeded paper plays the recording. Any other paper
 * opens in the file reader, with its claims as highlights a later message can cite.
 */

import { ArtefactViewer, type ArtefactViewerHandle } from "@lilac/artefact-viewer/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { lilacHost } from "../artefacts/host";
import type { PdfMark } from "../viewers/PdfViewer";
import { applyLab, type Claim, claimFromHighlight, type LabAction } from "./model";
import { citeClaim, paperHtml } from "./paper";
import { isSeedDraft, linesAt, SEED_DRAFT, SEED_FRAMES, SEED_PARAGRAPHS } from "./seed";
import { type Line, Thread } from "./Thread";
import {
  claimMessage,
  claimsFromReply,
  type PaperText,
  paperFromLink,
  paragraphsFromHtml,
  paragraphsFromText,
} from "./text";

const PdfViewer = lazy(() =>
  import("../viewers/PdfViewer").then((module) => ({ default: module.PdfViewer })),
);

type Paper = PaperText & { claims: Claim[]; pdf?: Uint8Array; selected?: string; lens?: string };

const answerFor = (text: string, claims: Claim[]) => {
  const hit = claims.find((claim) => text.includes(claim.text) || text.includes(claim.excerpt.slice(0, 48)));
  if (!hit) return "The claims are on the paper. Cite one to ask about it.";
  const fail = hit.checks.find((check) => check.status === "fail" && !check.struck);
  return fail?.note || hit.lab?.note || hit.opposite?.text || hit.text;
};

async function claimsFor(paragraphs: PaperText["paragraphs"]): Promise<Claim[]> {
  const paper = paragraphs.map((paragraph) => paragraph.text).join("\n");
  try {
    const response = await fetch("/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: claimMessage(paragraphs) }] }),
    });
    if (!response.ok) return claimsFromReply("", paragraphs, paper);
    const body = (await response.json()) as { text?: string };
    return claimsFromReply(body.text ?? "", paragraphs, paper);
  } catch {
    return claimsFromReply("", paragraphs, paper);
  }
}

export function Chat() {
  const [draft, setDraft] = useState(SEED_DRAFT);
  const [lines, setLines] = useState<Line[]>([]);
  const [paper, setPaper] = useState<Paper>();
  const [busy, setBusy] = useState<string>();
  const [play, setPlay] = useState(0);
  const viewer = useRef<ArtefactViewerHandle>(null);
  const spoken = useRef(SEED_DRAFT);
  const nextId = useRef(1);

  // One recording per Enter. Reduced motion jumps to the last beat.
  useEffect(() => {
    if (play === 0) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frames = reduce ? [SEED_FRAMES[SEED_FRAMES.length - 1]] : SEED_FRAMES;
    const timers = frames.map((frame) =>
      setTimeout(
        () => {
          const you = spoken.current;
          setLines(
            linesAt(frame.ms, you).map((text, index) => ({
              id: `s${index}`,
              who: index === 0 ? "you" : "blackboard",
              text,
            })),
          );
          setPaper({
            title: frame.title,
            source: SEED_DRAFT,
            paragraphs: SEED_PARAGRAPHS.map((text) => ({ text })),
            claims: frame.claims,
            selected: frame.selected,
            lens: frame.lens,
          });
        },
        reduce ? 0 : frame.ms,
      ),
    );
    return () => timers.forEach(clearTimeout);
  }, [play]);

  useEffect(() => {
    // A new mark list rebuilds the paper, so the open claim is scrolled again after that frame loads.
    if (paper?.selected && paper.claims.length) viewer.current?.reveal(paper.selected);
  }, [paper?.selected, paper?.claims]);

  function say(who: Line["who"], text: string) {
    const id = `m${nextId.current++}`;
    setLines((current) => [...current, { id, who, text }]);
  }

  function playSeed(text: string) {
    setBusy(undefined);
    setDraft("");
    spoken.current = text;
    setLines([{ id: "you", who: "you", text }]);
    setPlay((count) => count + 1);
  }

  async function openPaper(next: PaperText & { pdf?: Uint8Array }, lead: string) {
    setBusy("Reading the paper.");
    setPlay(0);
    const claims = await claimsFor(next.paragraphs);
    setBusy(undefined);
    say("you", lead);
    say("blackboard", "Cut into claims.");
    setDraft("");
    setPaper({ ...next, claims, selected: claims[0]?.id });
  }

  async function onFile(file: File) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (pdf) {
        const { paragraphsFromPdf } = await import("./pdf");
        const paragraphs = await paragraphsFromPdf(bytes);
        if (!paragraphs.length) throw new Error("This PDF has no text to cut.");
        await openPaper({ title: file.name, source: file.name, paragraphs, pdf: bytes }, file.name);
        return;
      }
      const raw = new TextDecoder().decode(bytes);
      const paragraphs = file.name.toLowerCase().endsWith(".html")
        ? paragraphsFromHtml(raw)
        : paragraphsFromText(raw);
      if (!paragraphs.length) throw new Error("This file has no paragraphs to cut.");
      await openPaper({ title: file.name.replace(/\.[^.]+$/, ""), source: file.name, paragraphs }, file.name);
    } catch (error) {
      setBusy(undefined);
      say("blackboard", error instanceof Error ? error.message : "Could not read that file.");
    }
  }

  async function onSubmit() {
    const text = draft.trim();
    if (!text || busy) return;
    if (!paper && isSeedDraft(text)) {
      playSeed(text);
      return;
    }
    if (!paper && (text.includes("http") || text.includes("10."))) {
      setDraft("");
      try {
        const next = await paperFromLink(text);
        await openPaper(next, text);
      } catch (error) {
        setBusy(undefined);
        say("you", text);
        say("blackboard", error instanceof Error ? error.message : "Could not open that link.");
      }
      return;
    }
    if (paper) {
      setDraft("");
      say("you", text);
      say("blackboard", answerFor(text, paper.claims));
    }
  }

  function addExcerpt(excerpt: string, page?: number) {
    setPaper((current) => {
      if (!current) return current;
      const paperText = current.paragraphs.map((paragraph) => paragraph.text).join("\n");
      const claim = claimFromHighlight(`c${current.claims.length + 1}`, excerpt, paperText, page);
      return { ...current, claims: [...current.claims, claim], selected: claim.id };
    });
  }

  function onLab(id: string, action: LabAction, note: string) {
    setPaper((current) =>
      current
        ? {
            ...current,
            claims: current.claims.map((claim) => (claim.id === id ? applyLab(claim, action, note) : claim)),
          }
        : current,
    );
  }

  const html = paper
    ? paperHtml(
        paper.title,
        paper.paragraphs.map((paragraph) => paragraph.text),
        paper.claims,
      )
    : "";
  const selected = paper?.claims.find((claim) => claim.id === paper.selected);
  const mark: PdfMark | undefined = selected?.excerpt
    ? { page: selected.page ?? 1, text: selected.excerpt }
    : undefined;

  return (
    <div className={paper ? "desk open" : "desk"}>
      <Thread
        lines={lines}
        claims={paper?.claims ?? []}
        selected={paper?.selected}
        lens={paper?.lens}
        draft={draft}
        busy={busy}
        onDraft={setDraft}
        onSubmit={() => void onSubmit()}
        onFile={(file) => void onFile(file)}
        onSelect={(id) => setPaper((current) => (current ? { ...current, selected: id } : current))}
        onCite={(claim) =>
          setDraft((current) =>
            current.trim() ? `${current.trim()}\n${citeClaim(claim)}` : citeClaim(claim),
          )
        }
        onLab={onLab}
      />
      {paper ? (
        <div className="desk-paper" data-quote-source={paper.title}>
          {paper.pdf ? (
            <Suspense fallback={null}>
              <PdfViewer bytes={paper.pdf} mark={mark} onText={addExcerpt} />
            </Suspense>
          ) : (
            <ArtefactViewer
              ref={viewer}
              html={html}
              title={paper.title}
              host={lilacHost}
              mode="full"
              toggle="inline"
              readingFont={{ font: "Lora, Georgia, serif" }}
              onAnnotate={(op) => {
                if (op.type === "add" && op.annotation.kind === "highlight") addExcerpt(op.annotation.quote);
              }}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
