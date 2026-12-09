import { useState } from "react";
import { useApp } from "../workspace/app-context";
import { useWidget } from "./use-widget";
import { needsRoom, WidgetBody } from "./WidgetBody";
import { WidgetSave } from "./WidgetSave";

/**
 * A widget an agent shows in the chat: the live widget, not a snapshot. Every card of a widget redraws on
 * each change. Only the newest card (`live`) is drawn in full; an older one is a link down to it, so the
 * chat never holds two copies.
 */
export function WidgetCard({ id, live }: { id: string; live: boolean }) {
  const { core, openArtefact } = useApp();
  const { state, apply } = useWidget(core, id);
  const [error, setError] = useState<string>();
  if (!state) return null;
  if ("error" in state) return <p className="widget-missing">Not on this machine</p>;
  if (!live)
    return (
      <button
        type="button"
        className="widget-link"
        onClick={() =>
          document
            .querySelector(`[data-widget="${id}"]`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" })
        }
      >
        {`${state.widget.title}, shown below`}
      </button>
    );
  return (
    <div className="widget-card" data-widget={id} data-wide={needsRoom(state.widget) ? "" : undefined}>
      <WidgetBody widget={state.widget} apply={apply} compact />
      <WidgetSave
        widget={state.widget}
        onSave={() =>
          core?.call("widgets/save", { id }).then(
            () => setError(undefined),
            (failed: Error) => setError(failed.message),
          )
        }
        onOpen={openArtefact}
      />
      {error ? <p className="widget-error">{error}</p> : null}
    </div>
  );
}
