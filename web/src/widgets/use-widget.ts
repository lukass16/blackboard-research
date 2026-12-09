import type { Widget, WidgetOp } from "@lilac/core/widgets";
import { useCallback, useEffect, useState } from "react";
import type { Core } from "../core";

/**
 * One widget, live: read once, then replaced by every `widgets/changed` push for its id (an agent's edit,
 * a person's, another window's), so all the cards of a widget show the same latest state. `apply` sends a
 * person's edit as ops and resolves with the error text, if any.
 */
export function useWidget(core: Core | undefined, id: string) {
  const [state, setState] = useState<{ widget: Widget } | { error: string }>();

  useEffect(() => {
    if (!core) return;
    let live = true;
    core.call("widgets/read", { id }).then(
      (widget) =>
        live && setState((now) => (now && "widget" in now && now.widget.rev > widget.rev ? now : { widget })),
      (error: Error) => live && setState({ error: error.message }),
    );
    const off = core.on("widgets/changed", (widget) => {
      if (widget.id === id) setState({ widget });
    });
    return () => {
      live = false;
      off();
    };
  }, [core, id]);

  const apply = useCallback(
    async (ops: WidgetOp[]) => {
      try {
        await core?.call("widgets/apply", { id, ops });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    [core, id],
  );

  return { state, apply };
}
