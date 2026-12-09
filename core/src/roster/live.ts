import type { EditableChannel } from "../channel/edit-agent.js";
import { launchChanged } from "../channel/edit-agent.js";
import { rosterFromConfig } from "../channel/roster.js";
import { foldThreads } from "../channel/threads.js";
import type { ProjectConfig } from "../project.js";
import type { LiveRoster } from "./history.js";

/**
 * Applying a team to a running channel. An agent in a turn, or an agent an open thread still needs, blocks
 * it, so a lane or a thread is never cut in half. Agents that stay keep their sessions unless their launch
 * changed. Agents that leave are archived the way Remove does: the session closes and the checkout stays.
 */
export function liveRoster(input: {
  project: { config: ProjectConfig };
  channel: EditableChannel;
  sessions: { drop(name: string): Promise<void> };
}): LiveRoster {
  const { project, channel, sessions } = input;
  return {
    async check({ agents }) {
      const staying = new Set(agents.map(({ member }) => member.name.toLowerCase()));
      for (const { name } of channel.roster()) {
        if (channel.busy(name)) throw new Error(`${name} is in a turn. Wait for it to finish, then apply.`);
      }
      for (const thread of foldThreads(channel.history())) {
        const missing = thread.participants.find(
          (name) => name !== "user" && !staying.has(name.toLowerCase()),
        );
        if (thread.status === "open" && missing)
          throw new Error(`The thread "${thread.topic}" needs ${missing}. Close it first.`);
      }
      await channel.settled();
    },

    async swap({ agents }) {
      const next = rosterFromConfig({ agent: agents.map(({ member }) => member) });
      const before = channel.roster();
      for (const member of next) {
        const old = before.find((item) => item.name.toLowerCase() === member.name.toLowerCase());
        if (!old || !launchChanged(old, member)) continue;
        channel.retarget(old.name, member, true);
        await sessions.drop(member.name);
      }
      channel.replaceRoster(next);
      project.config.agent = next.map((member) => ({ ...member }));
      const stays = new Set(next.map((member) => member.name.toLowerCase()));
      for (const { name } of before) if (!stays.has(name.toLowerCase())) await sessions.drop(name);
    },
  };
}
