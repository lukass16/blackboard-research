import { type CliPermissionFlag, policyForCli } from "../agents/permission-policy.js";
import type { TraceEvent } from "../protocol.js";
import type { CoreClient } from "../rpc-client.js";

export type { CliPermissionFlag };

type TextOut = { write: (chunk: string) => void };

/** Permission prompts the core is still waiting on (no matching decision yet). */
function pendingPermissions(trace: TraceEvent[]) {
  return trace.filter(
    (event): event is Extract<TraceEvent, { kind: "permission" }> =>
      event.kind === "permission" &&
      !trace.some((other) => other.kind === "decision" && other.id === event.id),
  );
}

/**
 * Headless channel sessions cannot show the agent pane. Approve or deny every permission
 * prompt over the wire so turns do not hang.
 */
export async function attachHeadlessPolicy(client: CoreClient, flag: CliPermissionFlag, output: TextOut) {
  // The core judges with the same policy as the chat. This only answers what that policy still asks.
  const { mode, level, residual } = policyForCli(flag);
  await client.call("permissions/set", { mode, level, persist: false });
  if (residual === "deny") {
    output.write(
      "Headless mode denies prompts the permission policy still asks about. Reads inside the project are allowed. Pass --permissions allow for full access, which does not ask.\n",
    );
  }

  const answered = new Set<string>();
  const respond = async (id: string, agent: string, title: string) => {
    if (answered.has(id)) return;
    answered.add(id);
    const allow = residual === "allow";
    if (!allow) output.write(`permission denied: [${agent}] ${title}\n`);
    await client.call("permission/respond", { id, allow });
  };

  for (const event of pendingPermissions(await client.call("trace/list"))) {
    await respond(event.id, event.agent, event.title);
  }

  return client.on("trace/event", (event) => {
    if (event.kind === "permission") void respond(event.id, event.agent, event.title);
  });
}
