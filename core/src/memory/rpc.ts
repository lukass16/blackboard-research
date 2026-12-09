import type { Channel } from "../channel/engine.js";
import type { MemorySaved } from "../protocol.js";
import type { Handlers } from "../server.js";
import {
  appendMemory,
  listMemoryFiles,
  listTopics,
  listVersions,
  type MemoryRef,
  type MemoryScope,
  readMemory,
  restoreMemory,
  rewriteMemory,
} from "./store.js";

/**
 * The core's side of the memory tools. `canonical` turns the caller's name into its roster spelling, and
 * refuses a name that is not a member, so a call can only reach a real member's own folder.
 */
export function memoryHandlers(
  root: string,
  channel: Pick<Channel, "threadForNotes" | "noteSaved">,
  canonical: (name: string) => string,
): Pick<
  Handlers,
  | "memory/remember"
  | "memory/recall"
  | "memory/rewrite"
  | "memory/files"
  | "memory/read"
  | "memory/write"
  | "memory/restore"
> {
  // A thread note is the caller's open thread unless one is named, and only a participant has one.
  const refOf = (agent: string, scope: MemoryScope, name?: string): MemoryRef => {
    const owner = canonical(agent);
    return { agent: owner, scope, name: scope === "thread" ? channel.threadForNotes(owner, name) : name };
  };

  // A thread note the agent writes is not sent back to it on its next turn.
  const save = async (
    { agent, where, name }: { agent: string; where: MemoryScope; name?: string },
    write: (ref: MemoryRef) => Promise<MemorySaved>,
  ) => {
    const ref = refOf(agent, where, name);
    const saved = await write(ref);
    if (ref.scope === "thread" && ref.name)
      channel.noteSaved(ref.agent, ref.name, await readMemory(root, ref.agent, "thread", ref.name));
    return saved;
  };

  // A person's view: any member's files, whatever thread is open.
  const targetOf = ({ agent, scope, name }: MemoryRef): MemoryRef => ({
    agent: canonical(agent),
    scope,
    name,
  });

  return {
    "memory/files": ({ agent }) => listMemoryFiles(root, canonical(agent)),
    "memory/read": async (target) => {
      const ref = targetOf(target);
      return {
        text: await readMemory(root, ref.agent, ref.scope, ref.name),
        versions: await listVersions(root, ref),
      };
    },
    "memory/write": (target) => rewriteMemory(root, targetOf(target), target.text),
    "memory/restore": (target) => restoreMemory(root, targetOf(target), target.version),
    "memory/remember": (params) => save(params, (ref) => appendMemory(root, ref, params.text)),
    "memory/rewrite": (params) => save(params, (ref) => rewriteMemory(root, ref, params.text)),
    "memory/recall": async ({ agent, where, name }) => {
      const ref = refOf(agent, where, name);
      if (ref.scope === "topic" && !ref.name) {
        const topics = await listTopics(root, ref.agent);
        return { text: topics.map((topic) => `${topic.name}: ${topic.title}`).join("\n") || "(no topics)" };
      }
      return { text: (await readMemory(root, ref.agent, ref.scope, ref.name)).trim() || "(empty)" };
    },
  };
}
