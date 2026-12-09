import type { Methods } from "../protocol.js";
import { WIDGET_KINDS, type Widget } from "./model.js";
import type { Widgets } from "./store.js";

type Method =
  | "widgets/read"
  | "widgets/apply"
  | "widgets/save"
  | "widgets/list"
  | "widgets/create"
  | "widgets/update"
  | "widgets/show";
type Handlers = { [M in Method]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

/** An agent reads a widget as text: the ids its ops need are in it. */
const describe = (widget: Widget) => WIDGET_KINDS[widget.kind].describe(widget as never);

/**
 * The core's side of widgets. `widgets/read`, `widgets/apply` and `widgets/save` serve the app (a person's
 * edit is an op as `you`; saving as an artefact is the person's alone, so no agent tool reaches it). The rest serve an agent's tools, which name the caller. `post` puts a card for the widget in
 * the chat as the agent: only the newest card of a widget stays live, so an update posts nothing.
 */
export function widgetHandlers(
  widgets: Widgets,
  post: (agent: string, text: string, id: string) => void,
): Handlers {
  return {
    "widgets/read": ({ id }) => widgets.read(id),
    "widgets/apply": ({ id, ops }) => widgets.apply(id, ops, "you"),
    "widgets/save": ({ id }) => widgets.save(id),

    "widgets/list": async ({ id }) => {
      if (id) return { text: describe(await widgets.read(id)) };
      const all = await widgets.list();
      return {
        text: all.length
          ? all.map((w) => `${w.id} (${w.kind}) "${w.title}", changed by ${w.updatedBy}`).join("\n")
          : "No widgets yet.",
      };
    },

    "widgets/create": async ({ agent, kind, title, id, data, note }) => {
      const { widget, created } = await widgets.create(agent, kind, title, data, id);
      if (created) post(agent, note?.trim() || widget.title, widget.id);
      return {
        text: `${created ? "Created and shown in the chat." : "Already exists, reused (nothing changed). Use show_widget to show it again."}\n${describe(widget)}`,
      };
    },

    "widgets/update": async ({ agent, id, ops }) => ({
      text: `Updated. Every card of it redraws.\n${describe(await widgets.apply(id, ops, agent))}`,
    }),

    "widgets/show": async ({ agent, id, note }) => {
      const widget = await widgets.read(id);
      post(agent, note?.trim() || widget.title, widget.id);
      return { text: "Shown again in the chat. The older card collapses to a link." };
    },
  };
}
