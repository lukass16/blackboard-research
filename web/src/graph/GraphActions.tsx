import { type GraphSummary, graphLabel } from "@lilac/core/protocol";
import { useEffect, useRef, useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { Popover } from "../shell/Popover";
import { addedSummary, encodeFiles, GiveToAgent } from "./GraphFiles";

/** What the last action did, said once by whoever lists the graph. */
export type GraphNotice = { text: string; bad?: boolean };

/** Upload files into a graph, and answer with one line on what happened. */
export async function uploadToGraph(core: Core, name: string, files: File[]): Promise<GraphNotice> {
  try {
    const { encoded, unreadable } = await encodeFiles(files);
    const added = await core.call("graphs/addFiles", { name, files: encoded });
    const failed = [
      ...added.failed,
      ...unreadable.map((file) => ({ name: file, error: "Folders are not supported yet." })),
    ];
    return { text: addedSummary({ ...added, failed }), bad: failed.length > 0 };
  } catch (reason) {
    return { text: reason instanceof Error ? reason.message : String(reason), bad: true };
  }
}

/**
 * The menu on one graph's row, shared by the sidebar and the Knowledge window: add files, give it to an agent
 * and (when the list has room for it) settings. A graph only on the account has no files here, so it can be
 * handed out but not edited.
 */
export function GraphActions({
  core,
  graph,
  onGive,
  onSettings,
  onNotice,
}: {
  core?: Core;
  graph: GraphSummary;
  onGive: (name: string) => void;
  onSettings?: (name: string) => void;
  onNotice: (notice: GraphNotice) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <Popover
        label={`${graphLabel(graph.name)} actions`}
        className="graph-row-menu"
        trigger={<Icon name="overflow" size={14} />}
      >
        {(close) => {
          const item = (label: string, run: () => void) => (
            <button
              type="button"
              role="menuitem"
              className="header-menu-item"
              onClick={() => {
                close();
                run();
              }}
            >
              {label}
            </button>
          );
          return (
            <>
              {onSettings && !graph.remote ? item("Settings", () => onSettings(graph.name)) : null}
              {graph.remote ? null : item("Add files…", () => picker.current?.click())}
              {item("Give to an agent", () => onGive(graph.name))}
            </>
          );
        }}
      </Popover>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label="Add files"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!core || files.length === 0) return;
          onNotice({ text: "Adding…" });
          void uploadToGraph(core, graph.name, files).then(onNotice);
        }}
      />
    </>
  );
}

/** The hand-off view for one graph: what to paste to an outside agent, and a button to make its key. */
export function GiveGraph({ core, name, onBack }: { core?: Core; name: string; onBack: () => void }) {
  const [shared, setShared] = useState<{ text: string; site: string }>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    core?.call("graphs/handoff", { name }).then(setShared, (reason: Error) => setProblem(reason.message));
  }, [core, name]);
  if (!shared)
    return (
      <div className="graph-gallery">
        <button type="button" className="timeline-button" onClick={onBack}>
          Back
        </button>
        {problem ? <p className="graph-card-error">{problem}</p> : null}
      </div>
    );
  return (
    <GiveToAgent
      text={shared.text}
      onMake={async () => (await core?.call("graphs/makeToken", { name }))?.text ?? ""}
      onBack={onBack}
      onSite={() => window.open(shared.site, "_blank", "noopener")}
    />
  );
}
