import type { AgentDraft, Effort, Harness, RosterMember } from "../protocol.js";
import type { CoreCall, Tool } from "../research/mcp.js";

/**
 * The channel tools, served by the same `lilac` MCP server to channel members only.
 * `ask_agent` is the agents-as-tools pattern: the caller blocks on the callees, so who asks whom forms
 * a call tree. Not waiting is a plain message, the peer style. The thread tools open, close, and read
 * threads by id, so no exact text syntax is needed. The core posts the same lines an `@` or `thread:` makes.
 */

/** Shown to a channel member with the research guidance. */
export const CHANNEL_GUIDANCE = [
  "To ask or delegate to other channel members, call ask_agent with one or more names; replies come back as the tool result.",
  "Coordinator: open_thread starts a side conversation, close_thread ends it with a summary. read_thread(id) shows a thread's lines, list_threads finds the others, invite_to_thread adds members, rename_thread changes a topic. When asked to start a thread, infer the topic, participants, opening message and done_when from the conversation and open it at once; ask only if the request is truly ambiguous. In a loop or sweep thread the judges end each review with critic_verdict.",
  "Coordinator: propose_agent suggests a new agent. A person confirms in the channel before it exists.",
  "Coordinator: edit_agent changes existing agents' harness, provider, model or effort natively, the same save as the Edit agent dialog. Never edit lilac.toml by hand or ask permission to; call edit_agent.",
  "request_login signs the person in to GitHub, Claude, Codex, or an https page. Their client opens the browser. The reply never contains a token.",
].join(" ");

const text = { type: "string" };
const names = { type: "array", items: text };

export const CHANNEL_TOOLS: Tool[] = [
  {
    name: "ask_agent",
    description: [
      "Ask other channel members a question or give them a task, and get their replies back.",
      '`to` is a list of names from your "You may address" line; every one gets the same `message`, in parallel.',
      "`message` stands alone: they see only what you send. For a task, `done_when` says when it is finished.",
      "If someone needs more than about a minute, the result says so and that reply arrives as your next message; end your turn then.",
      "`wait: false` sends without waiting, so you keep working and the replies arrive as your next messages.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { to: names, message: text, done_when: text, wait: { type: "boolean" } },
      required: ["to", "message"],
    },
  },
  {
    name: "open_thread",
    description: [
      "Coordinator only. Open a thread: a side conversation only its participants see.",
      "Everyone else sees one stub line (id, topic, participants, status, size).",
      "`participants` are member names; each gets `message` inside the thread. They may talk to each other there,",
      "and a reply that names no one comes back to you as your next message.",
      "`message` stands alone, because a thread starts with no channel history. A thread cannot open another thread.",
      "Returns the readable thread id (`damping`), made from the topic; `id` picks your own.",
      'Optional `workflow` {"kind":"loop","generator":"Name","critic":"Name"} makes it a generator/critic loop: only the generator gets `message`,',
      "its reply goes to the critic, the critic's verdict sends it back or ends the loop, and you are told when it ends. The channel counts rounds and stops the loop. The two are different members, each on its own model.",
      'Optional `workflow` {"kind":"sweep","readers":["A","B"],"writer":"Name","checker":"Checker","critic":"Name"} with `task` (a $codeword with an accepted brief) makes it a literature sweep:',
      "the readers get `message` and work side by side, the writer writes the Task's report, the checker and then the critic judge it, and you are told when it ends. All are different members, and the critic runs a different model from the writer. The participants join the Task.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        topic: text,
        participants: names,
        message: text,
        done_when: text,
        id: text,
        workflow: { type: "object" },
        task: text,
      },
      required: ["topic", "participants", "message"],
    },
  },
  {
    name: "critic_verdict",
    description: [
      "Critic of a loop thread, or checker or critic of a sweep thread, on your turn only. End your review with a verdict, then end your turn.",
      "`decision` is approve (a loop ends, a sweep goes on to the critic or ends, and the lead closes it) or revise (your `feedback` goes to the generator or writer for another round).",
      "The checker cannot approve while the report has a hard check failure.",
      "Without a verdict, your reply counts as revise.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { decision: text, feedback: text },
      required: ["decision"],
    },
  },
  {
    name: "invite_to_thread",
    description: [
      "Coordinator only. Add existing members to an open thread. `id` is the thread, `participants` the members to add.",
      "With `message`, each of them is sent it inside the thread; it must stand alone. They read the thread's earlier lines in their own thread session.",
      "To get a member that does not exist yet, propose_agent first.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { id: text, participants: names, message: text },
      required: ["id", "participants"],
    },
  },
  {
    name: "rename_thread",
    description:
      "Coordinator only. Give an open thread a clearer topic. `id` is the thread; its id stays the same. A person can rename and remove members from the thread's header too.",
    inputSchema: { type: "object", properties: { id: text, topic: text }, required: ["id", "topic"] },
  },
  {
    name: "close_thread",
    description:
      "Close a thread you opened. `summary` is the result and decision: the only part the rest of the channel reads. Without `id`, closes the thread of your current turn, else your latest open one.",
    inputSchema: { type: "object", properties: { summary: text, id: text }, required: ["summary"] },
  },
  {
    name: "propose_agent",
    description: [
      "Coordinator only. Propose a new agent. A person sees a card in the channel and presses Create, Edit or Dismiss; nothing exists until then, so do not use the agent yet.",
      "`name` is one @mention (a letter, then letters, digits, _ or -). `role` is a short label. `harness` is claude-code, codex or opencode. `model` is optional.",
      "`skills` are refs like project/<name> or app/<name>, and `graphs` are graph names, both only ones that exist and the agent needs.",
      "`reason` is one plain sentence on why the project needs this agent.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        name: text,
        role: text,
        harness: text,
        model: text,
        skills: names,
        graphs: names,
        reason: text,
      },
      required: ["name", "harness", "reason"],
    },
  },
  {
    name: "edit_agent",
    description: [
      "Coordinator only. Change the harness, provider, model or effort of existing agents: the same save as the Edit agent dialog, applied at once.",
      "Do not edit lilac.toml by hand and do not ask the person for permission; call this.",
      "`agents` are the member names (one call sets them all the same). Omitted settings stay as they are.",
      "Changing `harness` clears provider, model and effort unless you pass them. `harness` is claude-code, codex or opencode; for opencode `provider` is its provider id and `model` its model id.",
      "An agent in a turn cannot be edited yet: it is reported, so retry it after the turn.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: { agents: names, harness: text, provider: text, model: text, effort: text },
      required: ["agents"],
    },
  },
  {
    name: "read_thread",
    description:
      "The lines of one thread, by its id (`damping` or `#damping`). `tail` returns only the last lines. Use it when a thread's details matter to you.",
    inputSchema: {
      type: "object",
      properties: { id: text, tail: { type: "integer" } },
      required: ["id"],
    },
  },
  {
    name: "list_threads",
    description:
      "One stub per thread, newest first: id, topic, participants, status, size. `status` is open or closed. Use it to find a thread you were never told about.",
    inputSchema: { type: "object", properties: { status: text }, required: [] },
  },
];

/** The result for a channel tool, or `undefined` if `name` is not one. `agent` is the calling member. */
export async function callChannelTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  if (!CHANNEL_TOOLS.some((tool) => tool.name === name)) return undefined;
  if (!agent) throw new Error(`${name} is only for channel members`);
  const doneWhen =
    typeof args.done_when === "string" && args.done_when.trim() ? args.done_when.trim() : undefined;
  if (name === "ask_agent") {
    const { answer } = (await call("channel/ask", {
      from: agent,
      to: nameList(args.to, "to"),
      text: need(args, "message"),
      ...(doneWhen ? { doneWhen } : {}),
      ...(args.wait === false ? { wait: false } : {}),
    })) as { answer: string };
    return answer;
  }
  if (name === "critic_verdict") {
    const decision = args.decision === "approve" || args.decision === "revise" ? args.decision : undefined;
    if (!decision) throw new Error("decision is approve or revise");
    const feedback = typeof args.feedback === "string" ? args.feedback : undefined;
    const { note } = (await call("channel/thread/verdict", {
      from: agent,
      decision,
      ...(feedback ? { feedback } : {}),
    })) as { note: string };
    return note;
  }
  if (name === "open_thread") {
    const spec = args.workflow as Record<string, unknown> | undefined;
    const workflow = !spec
      ? undefined
      : spec.kind === "sweep"
        ? {
            kind: "sweep" as const,
            readers: nameList(spec.readers, "readers"),
            writer: need(spec, "writer"),
            checker: need(spec, "checker"),
            critic: need(spec, "critic"),
          }
        : spec.kind === "loop"
          ? { kind: "loop" as const, generator: need(spec, "generator"), critic: need(spec, "critic") }
          : undefined;
    if (spec && !workflow) throw new Error('workflow.kind must be "loop" or "sweep"');
    const { id } = (await call("channel/thread/open", {
      from: agent,
      topic: need(args, "topic"),
      participants: nameList(args.participants, "participants"),
      text: need(args, "message"),
      ...(doneWhen ? { doneWhen } : {}),
      ...(typeof args.id === "string" && args.id.trim() ? { id: args.id.trim() } : {}),
      ...(workflow ? { workflow } : {}),
      ...(typeof args.task === "string" && args.task.trim()
        ? { task: args.task.trim().replace(/^\$/, "").toLowerCase() }
        : {}),
    })) as { id: string };
    return `Opened thread ${id}. Replies arrive as your next messages. Close it with close_thread.`;
  }
  if (name === "invite_to_thread") {
    const { added } = (await call("channel/thread/invite", {
      from: agent,
      id: need(args, "id"),
      names: nameList(args.participants, "participants"),
      ...(typeof args.message === "string" && args.message.trim() ? { text: args.message.trim() } : {}),
    })) as { added: string[] };
    return `Added ${added.join(", ")} to the thread.`;
  }
  if (name === "rename_thread") {
    const { id } = (await call("channel/thread/edit", {
      from: agent,
      id: need(args, "id"),
      topic: need(args, "topic"),
    })) as { id: string };
    return `Renamed thread ${id}.`;
  }
  if (name === "close_thread") {
    const id = typeof args.id === "string" && args.id.trim() ? args.id.trim() : undefined;
    const closed = (await call("channel/thread/close", {
      from: agent,
      summary: need(args, "summary"),
      ...(id ? { id } : {}),
    })) as { id: string };
    return `Closed thread ${closed.id}.`;
  }
  if (name === "propose_agent") {
    const optional = (key: string) =>
      typeof args[key] === "string" && args[key].trim() ? args[key].trim() : undefined;
    const list = (key: string) => (args[key] === undefined ? [] : nameList(args[key], key));
    const { note } = (await call("agents/propose", {
      by: agent,
      draft: {
        name: need(args, "name"),
        harness: need(args, "harness"),
        ...(optional("role") ? { role: optional("role") } : {}),
        ...(optional("model") ? { model: optional("model") } : {}),
      },
      skills: list("skills"),
      graphs: list("graphs"),
      reason: need(args, "reason"),
    })) as { note: string };
    return note;
  }
  if (name === "edit_agent") {
    const roster = (await call("agents/roster", {})) as RosterMember[];
    if (!roster.some((member) => member.coordinator && member.name === agent))
      throw new Error("Only the coordinator edits agents. Ask it with ask_agent.");
    const optional = (key: string) =>
      typeof args[key] === "string" && args[key].trim() ? args[key].trim() : undefined;
    const results: string[] = [];
    // One at a time: each save rewrites lilac.toml, and one busy agent must not stop the rest.
    for (const target of nameList(args.agents, "agents")) {
      const member = roster.find((item) => item.name.toLowerCase() === target.toLowerCase());
      if (!member) {
        results.push(`${target}: no such agent`);
        continue;
      }
      const harness = (optional("harness") ?? member.harness) as Harness;
      // A model belongs to its harness, so a new harness starts without the old one's settings.
      const kept = harness === member.harness ? member : undefined;
      const provider = optional("provider") ?? kept?.provider;
      const model = optional("model") ?? kept?.model;
      const effort = (optional("effort") ?? kept?.effort) as Effort | undefined;
      const next: AgentDraft = {
        name: member.name,
        role: member.role,
        harness,
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        color: member.color,
      };
      try {
        await call("agents/edit", { name: member.name, next });
        results.push(
          `${member.name}: ${harness}${provider ? ` ${provider}` : ""}${model ? ` ${model}` : ""}`,
        );
      } catch (error) {
        results.push(`${member.name}: ${(error as Error).message}`);
      }
    }
    return results.join("\n");
  }
  if (name === "list_threads") {
    const status = args.status === "open" || args.status === "closed" ? args.status : undefined;
    const { text: stubs } = (await call("channel/thread/list", status ? { status } : {})) as { text: string };
    return stubs;
  }
  const tail = typeof args.tail === "number" && args.tail > 0 ? Math.floor(args.tail) : undefined;
  const { text: lines } = (await call("channel/thread/read", {
    id: need(args, "id"),
    ...(tail ? { tail } : {}),
  })) as { text: string };
  return lines;
}

function need(args: Record<string, unknown>, key: string) {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Need a ${key}`);
  return value.trim();
}

/** Member names. One name as a string is accepted too, and a leading `@` is dropped, as the chat writes it. */
function nameList(value: unknown, key: string) {
  const list = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(list) || list.some((item) => typeof item !== "string"))
    throw new Error(`${key} is a list of member names`);
  const cleaned = (list as string[]).map((item) => item.trim().replace(/^@/, "")).filter(Boolean);
  if (cleaned.length === 0) throw new Error(`Need at least one name in ${key}`);
  return cleaned;
}
