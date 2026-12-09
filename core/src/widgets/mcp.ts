import type { CoreCall, Tool } from "../research/mcp.js";
import { WIDGET_KIND_NAMES } from "./model.js";

/**
 * The widget tools, served by the same `lilac` MCP server. The caller is the server's `LILAC_AGENT`, never
 * an argument. Each widget kind has a skill (`core/skills/widget-<kind>/`) that says what `data` and `ops` look like.
 */

const text = { type: "string" };

export const WIDGET_TOOLS: Tool[] = [
  {
    name: "list_widgets",
    description:
      "The widgets in this project: id, kind, title. Call it before making one, and reuse a widget that fits instead of making a second. With `id`, the widget in full: its rows or stages, with the ids your ops need, and any edits the user made.",
    inputSchema: { type: "object", properties: { id: text }, required: [] },
  },
  {
    name: "create_widget",
    description: [
      `Make a live widget: a card in the chat that you keep updating. Kinds: ${WIDGET_KIND_NAMES.join(", ")}. The widget-<kind> skill says what \`data\` holds. For a table request, make this widget and do not also write a markdown table.`,
      "`id` is a short slug (sweep-results). If a widget with that id exists you get it back unchanged, so asking for the same widget twice shows one.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { kind: text, title: text, id: text, data: { type: "object" }, note: text },
      required: ["kind", "title"],
    },
  },
  {
    name: "update_widget",
    description:
      "Change a widget with `ops`, a list applied together: all of them or none. Its card in the chat redraws in place, and nothing new is posted. The widget-<kind> skill lists the ops. Returns the widget as it now is.",
    inputSchema: {
      type: "object",
      properties: { id: text, ops: { type: "array", items: { type: "object" } } },
      required: ["id", "ops"],
    },
  },
  {
    name: "show_widget",
    description:
      "Post an existing widget again, lower in the chat, when its card has scrolled out of view. The newest card is the live one and older cards collapse to a link. `note` is the line above the card. Use it when the user asks for a widget you already made.",
    inputSchema: { type: "object", properties: { id: text, note: text }, required: ["id"] },
  },
];

/** The result for a widget tool, or `undefined` if `name` is not one. `agent` is the calling member. */
export async function callWidgetTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  if (!WIDGET_TOOLS.some((tool) => tool.name === name)) return undefined;
  if (!agent) throw new Error(`${name} is only for channel members`);
  const optional = (key: string) => (typeof args[key] === "string" && args[key] ? args[key] : undefined);
  const need = (key: string) => {
    const value = optional(key);
    if (!value?.trim()) throw new Error(`Need a ${key}`);
    return value;
  };
  const tools = {
    list_widgets: () => call("widgets/list", { agent, id: optional("id") }),
    create_widget: () =>
      call("widgets/create", {
        agent,
        kind: need("kind"),
        title: need("title"),
        id: optional("id"),
        data: args.data,
        note: optional("note"),
      }),
    update_widget: () => call("widgets/update", { agent, id: need("id"), ops: args.ops }),
    show_widget: () => call("widgets/show", { agent, id: need("id"), note: optional("note") }),
  };
  return ((await tools[name as keyof typeof tools]()) as { text: string }).text;
}
