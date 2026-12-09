import { signedIn } from "../remote/commands.js";
import { deleteSyncedCopy, readSyncState, turnSyncOff, turnSyncOn } from "./sync.js";

export const SYNC_USAGE = "lilac sync on | off | status | delete [--project <dir>]";

/**
 * `lilac sync`: share this project's chat with its other machines through your account. It only edits
 * `.lilac/sync.json`, which a running core for the project notices by itself.
 */
export async function runSyncCommand(action: string | undefined, project: string): Promise<string> {
  if (action === "status") {
    const state = await readSyncState(project);
    return state ? `Chat sync is on (project ${state.project} on ${state.server}).` : "Chat sync is off.";
  }
  if (action === "off") {
    await turnSyncOff(project);
    return "Chat sync is off. The platform keeps its copy; `lilac sync delete` removes it.";
  }
  if (action !== "on" && action !== "delete") throw new Error(`usage: ${SYNC_USAGE}`);
  const { server, api } = await signedIn([]);
  const account = { server, remote: api };
  if (action === "on") {
    const state = await turnSyncOn(project, account);
    return `Chat sync is on (project ${state.project}). A running core starts sending at once.`;
  }
  await deleteSyncedCopy(project, account);
  return "Deleted the synced copy. Chat sync is off. This machine keeps its chat.";
}
