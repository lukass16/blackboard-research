import { INSTALL_COMMANDS } from "./agents/install.js";
import { loginShellLine, planLoginLine, planLoginMarker } from "./agents/login.js";
import type { Notifications } from "./protocol.js";
import type { Handlers } from "./server.js";
import type { Terminals } from "./terminal.js";

type Notify = <N extends keyof Notifications>(method: N, params: Notifications[N]) => void;

/**
 * The shell, install, and login methods. The project core and the home-screen shell both serve these,
 * so Install and Log in work with or without a project open. `ready` holds the first shell until the
 * project's Python is up.
 */
export function shellHandlers(
  terminals: Terminals,
  notify: Notify,
  ready: Promise<unknown> = Promise.resolve(),
) {
  return {
    "terminal/open": async (params) => {
      await ready;
      return terminals.open(params);
    },
    "terminal/write": ({ id, data }) => {
      terminals.write(id, data);
      return null;
    },
    "terminal/resize": ({ id, cols, rows }) => {
      terminals.resize(id, cols, rows);
      return null;
    },
    "terminal/close": async ({ id }) => {
      await terminals.close(id);
      return null;
    },
    // The terminal shell runs the official CLI. The completion mark is not a token, and the CLI's
    // output is not parsed. `logins/exited` is the cue to ask for status again.
    "logins/start": async ({ harness }) => {
      if (harness !== "claude" && harness !== "codex") throw new Error(`Unknown login: ${harness}`);
      const { line, mark } = planLoginLine(harness, planLoginMarker());
      await ready;
      return terminals.run(line, mark, () => notify("logins/exited", { harness }));
    },
    // Same terminal and completion mark as a login, so the install is visible and can be interrupted.
    "tools/install": async ({ tool }) => {
      const command = INSTALL_COMMANDS[tool];
      if (!command) throw new Error(`Unknown tool: ${tool}`);
      const { line, mark } = loginShellLine(command, planLoginMarker());
      await ready;
      return terminals.run(line, mark, () => notify("tools/installed", { tool }));
    },
  } satisfies Partial<Handlers>;
}
