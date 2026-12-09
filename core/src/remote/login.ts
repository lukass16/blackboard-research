import os from "node:os";
import { saveCredential } from "./account.js";
import type { ControlPlane } from "./api.js";
import type { LoginStart } from "./wire.js";

/**
 * `lilac login` and the app's "Sign in" (wire contract §2): ask the server for a short code, show it, and
 * poll until the person approves this machine in the browser. The approval returns this machine's own
 * token once; it is saved for this server only. The device code and the token are never shown.
 */
export async function login({
  dir,
  server,
  api,
  client,
  show,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  signal,
}: {
  dir: string;
  server: string;
  api: ControlPlane;
  client: "cli" | "app";
  /** Show the code and the link (the CLI prints them, the app opens the browser). */
  show: (start: LoginStart) => void;
  sleep?: (ms: number) => Promise<unknown>;
  signal?: AbortSignal;
}): Promise<{ machineId: string }> {
  const start = await api.loginStart({
    machineName: os.hostname().slice(0, 100),
    client,
    os: process.platform,
    arch: process.arch,
  });
  show(start);
  let interval = start.interval;
  const deadline = Date.now() + start.expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(interval * 1000);
    if (signal?.aborted) throw new Error("Sign-in cancelled.");
    const poll = await api.loginPoll(start.deviceCode);
    if (poll.status === "approved") {
      await saveCredential(dir, server, { machineId: poll.machineId, token: poll.token });
      return { machineId: poll.machineId };
    }
    if (poll.status === "slow_down") interval = poll.interval;
    if (poll.status === "denied") throw new Error("The sign-in was denied in the browser.");
    if (poll.status === "expired") break;
  }
  throw new Error("The code expired. Run `lilac login` again.");
}
