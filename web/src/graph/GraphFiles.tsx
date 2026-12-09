import type { Methods } from "@lilac/core/protocol";
import { type ReactNode, useState } from "react";
import { dragHasFiles } from "../workspace/attachments-ui";

/** What the core answers to `graphs/addFiles`. */
export type AddedFiles = Methods["graphs/addFiles"]["result"];

/** Dropped files as the core takes them: a name and the bytes in base64. A folder cannot be read, so it is named. */
export async function encodeFiles(files: File[]) {
  const encoded: { name: string; base64: string }[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let index = 0; index < bytes.length; index += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
      encoded.push({ name: file.name, base64: btoa(binary) });
    } catch {
      unreadable.push(file.name);
    }
  }
  return { encoded, unreadable };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** One line on what a drop did. Only what happened is named. */
export function addedSummary({ added, changed, unchanged, failed }: AddedFiles): string {
  const done = [
    added && `${plural(added, "file")} added`,
    changed && `${changed} updated`,
    unchanged && `${unchanged} unchanged`,
  ].filter(Boolean);
  const bad = failed.slice(0, 2).map((file) => `${file.name}: ${file.error}`);
  return [...done, ...bad, ...(failed.length > 2 ? [`${failed.length - 2} more failed`] : [])].join(" · ");
}

/** The window as a drop target for files from the desktop. Anything else dragged over it is left alone. */
export function FileDrop({
  label,
  onFiles,
  children,
}: {
  /** Where the files go, said on the overlay. */
  label: string;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  return (
    // The window is the target. It is not a control, so it stays a plain region.
    // biome-ignore lint/a11y/noStaticElementInteractions: file drop on the window
    <div
      className="timeline-window"
      onDragEnter={(event) => {
        if (!dragHasFiles(event.dataTransfer.types)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragOver={(event) => {
        if (!dragHasFiles(event.dataTransfer.types)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        // Moving between the window's own children leaves one and enters another.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!dragHasFiles(event.dataTransfer.types)) return;
        event.preventDefault();
        setOver(false);
        const files = [...event.dataTransfer.files];
        if (files.length > 0) onFiles(files);
      }}
    >
      {over ? <div className="timeline-drop">Drop files to add them to {label}</div> : null}
      {children}
    </div>
  );
}

/**
 * What to paste to an outside agent so it can reach one graph. The block starts with a stand-in for the token;
 * "Make a token" makes a real one that reaches only this graph and swaps it in. It is shown once, here, and
 * the window keeps no copy once you leave. If the server refuses, the site is where tokens can still be made.
 */
export function GiveToAgent({
  text,
  onMake,
  onBack,
  onSite,
}: {
  text: string;
  onMake: () => Promise<string>;
  onBack: () => void;
  onSite: () => void;
}) {
  const [block, setBlock] = useState(text);
  const [made, setMade] = useState(false);
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState(false);
  return (
    <div className="timeline-window">
      <div className="timeline-bar">
        <button type="button" className="timeline-button" onClick={onBack}>
          Back
        </button>
        <span className="timeline-reading">Give to an agent</span>
      </div>
      <div className="timeline-handoff">
        <ol className="timeline-steps">
          <li>
            <button
              type="button"
              className="timeline-button"
              disabled={making || made}
              onClick={() => {
                setMaking(true);
                setProblem(undefined);
                onMake().then(
                  (next) => {
                    setBlock(next);
                    setMade(true);
                    setMaking(false);
                  },
                  (reason: Error) => {
                    setProblem(reason.message);
                    setMaking(false);
                  },
                );
              }}
            >
              {making ? "Making…" : made ? "Token made" : "Make a token"}
            </button>
            <span>{made ? "Shown once. Copy it now." : "It reaches only this graph."}</span>
          </li>
          <li>
            <button
              type="button"
              className="timeline-button"
              onClick={() => {
                void navigator.clipboard?.writeText(block);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <span>Paste this to the agent.</span>
          </li>
        </ol>
        {problem ? (
          <p className="timeline-problem" role="alert">
            {problem}{" "}
            <button type="button" className="timeline-button" onClick={onSite}>
              Make one on the site
            </button>
          </p>
        ) : null}
        <pre className="timeline-block">{block}</pre>
      </div>
    </div>
  );
}
