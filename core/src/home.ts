import { homedir } from "node:os";
import { type Handlers, startServer } from "./server.js";
import { shellHandlers } from "./shell-handlers.js";
import { openTerminals } from "./terminal.js";

/**
 * The home screen's core: no project, only a shell in the home folder for Install and Log in. The desktop
 * app runs it while no project is open, on the port a project's core takes over.
 */
const terminals = openTerminals(
  homedir(),
  {},
  (id, data) => server.notify("terminal/output", { id, data }),
  (id, code) => server.notify("terminal/exit", { id, code }),
);
// Only the shell methods exist here. Any other method answers "Method not found".
const server = startServer(
  shellHandlers(terminals, (method, params) => server.notify(method, params)) as Handlers,
);
// Signals must exit explicitly for the `exit` hook to run.
process.once("exit", terminals.closeAll);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit());
