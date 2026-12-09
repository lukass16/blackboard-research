import { claudePlan, codexPlan, runLoginCommand } from "./login.js";

/**
 * Agent-started sign-in for GitHub, Claude, and Codex.
 * The official CLI is the OAuth client and keeps the credential. This layer only learns the
 * page to open and, when the CLI prints one, the one-time code the person types on that page.
 * Raw CLI output is never returned, logged, or kept after that.
 */

export const LOGIN_SERVICES = ["gh", "claude", "codex"] as const;
export type LoginService = (typeof LOGIN_SERVICES)[number];

/** Official login commands. No token flags: the CLI stores the credential itself. */
export const LOGIN_ARGV: Record<LoginService, readonly string[]> = {
  gh: ["gh", "auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"],
  claude: ["claude", "auth", "login"],
  codex: ["codex", "login", "--device-auth"],
};

const LABEL: Record<LoginService, string> = { gh: "GitHub", claude: "Claude", codex: "Codex" };

export function loginLabel(service: LoginService): string {
  return LABEL[service];
}

export function isLoginService(value: string): value is LoginService {
  return (LOGIN_SERVICES as readonly string[]).includes(value);
}

/** The page and the labeled one-time code, if this chunk of CLI output has them. Nothing else. */
export function readLoginPrompt(text: string): { url?: string; code?: string } {
  const raw = text.match(/https:\/\/[^\s<>"']+/)?.[0]?.replace(/[),.;]+$/, "");
  let url: string | undefined;
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:") url = parsed.toString();
    } catch {
      // Not a page yet. Wait for more output.
    }
  }
  const code = text.match(
    /(?:one-time code|user code|device code|verification code|code)\s*[:=]\s*([A-Z0-9]{4,8}-[A-Z0-9]{4,8})/i,
  )?.[1];
  return { ...(url ? { url } : {}), ...(code ? { code: code.toUpperCase() } : {}) };
}

/** `gh auth status` succeeded. The text can carry an account name, so only the boolean leaves. */
export function ghSignedIn(result: { code: number; stdout: string }): boolean {
  return result.code === 0 && /logged in to /i.test(result.stdout);
}

/** Drop a message that picked up a secret or a URL. Callers show the replacement, never the original. */
export function publicLoginError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/gh[opsu]_|github_pat_|sk-|eyJ|Bearer\s+\S+|https?:\/\//i.test(message)) {
    return new Error("Login failed.");
  }
  return error instanceof Error ? error : new Error(message);
}

/** A running login CLI. Output is for the session to parse, then discard. */
export type LoginRun = {
  write(data: string): void;
  kill(): void;
  onData(cb: (chunk: string) => void): void;
  onExit(cb: (code: number) => void): void;
};

export type LoginSpawn = (service: LoginService) => LoginRun | Promise<LoginRun>;
export type LoginProbe = (service: LoginService) => Promise<boolean>;

export type LoginBegin = { state: "prompt"; id: string; url: string; code?: string } | { state: "signed-in" };

const PROMPT_MS = 20_000;
const FINISH_MS = 180_000;

type Session = {
  service: LoginService;
  run: LoginRun;
  exited: Promise<number>;
  timer?: ReturnType<typeof setTimeout>;
};

/**
 * One login CLI at a time per service. `begin` returns when a page is showing, or when the CLI
 * was already signed in. `wait` returns when that CLI exits and the status check agrees.
 */
export function openLoginSessions(
  spawn: LoginSpawn = spawnLoginPty,
  probe: LoginProbe = probeLogin,
  timing: { promptMs?: number; finishMs?: number } = {},
) {
  const promptMs = timing.promptMs ?? PROMPT_MS;
  const finishMs = timing.finishMs ?? FINISH_MS;
  const sessions = new Map<string, Session>();
  const opening = new Set<LoginService>();
  let seq = 0;

  return {
    async begin(service: LoginService): Promise<LoginBegin> {
      if (opening.has(service) || [...sessions.values()].some((session) => session.service === service)) {
        throw new Error(`A ${LABEL[service]} login is already open.`);
      }
      opening.add(service);
      try {
        return await beginOne(service);
      } finally {
        opening.delete(service);
      }

      async function beginOne(service: LoginService): Promise<LoginBegin> {
        const run = holdOutput(await spawn(service));
        let buffer = "";
        let nudged = false;
        let settled = false;
        let exitCode = 1;
        let resolveExit: (code: number) => void = () => {};
        const exited = new Promise<number>((resolve) => {
          resolveExit = resolve;
        });
        const outcome = await new Promise<{ url: string; code?: string } | "exited" | "timeout">(
          (resolve) => {
            const timer = setTimeout(() => {
              if (settled) return;
              settled = true;
              buffer = "";
              run.kill();
              resolve("timeout");
            }, promptMs);
            run.onData((chunk) => {
              if (settled) return;
              buffer = (buffer + chunk).slice(-32_000);
              // The CLI is waiting for a key before it prints the page. A newline is not a secret.
              if (!nudged && /press enter/i.test(buffer)) {
                nudged = true;
                run.write("\r");
              }
              const found = readLoginPrompt(buffer);
              if (!found.url) return;
              settled = true;
              clearTimeout(timer);
              buffer = "";
              resolve({ url: found.url, ...(found.code ? { code: found.code } : {}) });
            });
            run.onExit((code) => {
              exitCode = code;
              resolveExit(code);
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              buffer = "";
              resolve("exited");
            });
          },
        );

        if (outcome === "timeout") throw new Error(`${LABEL[service]} did not show a login page.`);
        if (outcome === "exited") {
          if (exitCode === 0 && (await probe(service).catch(() => false))) return { state: "signed-in" };
          throw new Error(`${LABEL[service]} login ended before it showed a page.`);
        }
        const id = `login-${++seq}`;
        sessions.set(id, { service, run, exited });
        return { state: "prompt", id, url: outcome.url, ...(outcome.code ? { code: outcome.code } : {}) };
      }
    },

    /** True only when the CLI exited cleanly and the status command agrees. No CLI text. */
    async wait(id: string): Promise<{ ok: boolean }> {
      const session = sessions.get(id);
      if (!session) throw new Error("No such login.");
      const code = await new Promise<number>((resolve) => {
        const timer = setTimeout(() => {
          session.run.kill();
          resolve(-1);
        }, finishMs);
        session.timer = timer;
        void session.exited.then((exit) => {
          clearTimeout(timer);
          resolve(exit);
        });
      });
      clearTimeout(session.timer);
      sessions.delete(id);
      if (code !== 0) return { ok: false };
      return { ok: await probe(session.service).catch(() => false) };
    },

    cancel(id: string) {
      const session = sessions.get(id);
      if (!session) return;
      clearTimeout(session.timer);
      sessions.delete(id);
      session.run.kill();
    },

    closeAll() {
      for (const id of [...sessions.keys()]) this.cancel(id);
    },
  };
}

/** Keep output that arrives before a subscriber, so a fast CLI is not missed. */
function holdOutput(run: LoginRun): LoginRun {
  const chunks: string[] = [];
  let onChunk: ((chunk: string) => void) | undefined;
  let onDone: ((code: number) => void) | undefined;
  let exitCode: number | undefined;
  run.onData((chunk) => {
    if (onChunk) onChunk(chunk);
    else chunks.push(chunk);
  });
  run.onExit((code) => {
    if (onDone) onDone(code);
    else exitCode = code;
  });
  return {
    write: (data) => run.write(data),
    kill: () => run.kill(),
    onData(cb) {
      onChunk = cb;
      for (const chunk of chunks) cb(chunk);
      chunks.length = 0;
    },
    onExit(cb) {
      onDone = cb;
      if (exitCode !== undefined) cb(exitCode);
    },
  };
}

/** A pty, so `gh auth login` agrees to prompt. The MCP client opens the person's browser. */
export async function spawnLoginPty(service: LoginService): Promise<LoginRun> {
  const pty = await import("@lydell/node-pty");
  const [command, ...args] = LOGIN_ARGV[service];
  const env = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const term = pty.spawn(command, args, {
    name: "xterm-256color",
    cols: 100,
    rows: 30,
    cwd: process.cwd(),
    env,
  });
  return holdOutput({
    write: (data) => term.write(data),
    kill: () => {
      try {
        term.kill();
      } catch {
        // Already gone.
      }
    },
    onData: (cb) => term.onData(cb),
    onExit: (cb) => term.onExit(({ exitCode }) => cb(exitCode ?? 1)),
  });
}

/** Ask the official CLI. Status text stays here, because it can name an account. */
async function probeLogin(service: LoginService): Promise<boolean> {
  if (service === "gh") {
    const result = await runLoginCommand("gh", ["auth", "status"]);
    return ghSignedIn(result);
  }
  const spec =
    service === "claude"
      ? { command: "claude", args: ["auth", "status"] }
      : { command: "codex", args: ["login", "status"] };
  const result = await runLoginCommand(spec.command, spec.args);
  const status = service === "claude" ? claudePlan(result) : codexPlan(result);
  return status.state === "plan";
}
