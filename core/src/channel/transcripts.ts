import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { isDev } from "../agents/permission-policy.js";
import { agentSlug } from "./worktrees.js";

/**
 * Saved agent transcripts: one JSON-lines file per channel turn, so a slow, stalled or failed run can be
 * read after the fact. Lines are appended as they happen, so a turn that never ends still shows where it stopped.
 *
 *   .lilac/traces/transcripts/<agent>/<run>.jsonl   start, phase, update, stderr ... end
 *   .lilac/traces/transcripts.json                  { "on": boolean }, the Settings toggle
 *
 * `traces/` is git-ignored. Each line goes through `redact`, so keys never land on disk.
 */
// The pane still reads core.jsonl. This file is the one turn, kept after the run.

/** How a turn ended. `timeout` is a stop asked for because a caller gave up waiting. */
export type TranscriptExit = "finished" | "error" | "timeout" | "stopped";

/** Phases with a clock. `spawn`/`ready` only on a turn that started a fresh harness process. */
export type TranscriptPhase = "spawn" | "ready" | "prompt" | "first_token";

/** What the turn was given and who ran it. The first line of every transcript. */
export type TranscriptStart = {
  agent: string;
  thread?: string;
  harness?: string;
  provider?: string;
  model?: string;
  effort?: string;
  cwd: string;
  /** When the engine queued the turn. `queuedMs` in the end line is the wait before it ran. */
  queuedAt: number;
  prompt: string;
  context?: Array<{ uri: string; text: string }>;
  attachments?: string[];
};

export type TranscriptLine =
  | ({ kind: "start"; t: number } & TranscriptStart)
  | { kind: "phase"; t: number; phase: TranscriptPhase }
  | { kind: "update"; t: number; update: SessionUpdate }
  | { kind: "stderr"; t: number; text: string }
  | { kind: "permission"; t: number; title: string; verdict: "allow" | "deny" | "cancelled" }
  | { kind: "mcp"; t: number; name: string; result: "started" | "skipped"; reason?: string }
  | { kind: "truncated"; t: number; bytes: number }
  | {
      kind: "end";
      t: number;
      exit: TranscriptExit;
      stopReason?: string;
      error?: string;
      timings: TranscriptTimings;
    };

export type TranscriptTimings = {
  queuedMs: number;
  spawnMs?: number;
  firstTokenMs?: number;
  totalMs: number;
  tools: Array<{ id: string; title: string; status: string; ms: number }>;
};

/** One open turn. Every method is a no-op once the turn has ended. */
export type Transcript = {
  file: string;
  phase: (phase: TranscriptPhase) => void;
  update: (update: SessionUpdate) => void;
  stderr: (text: string) => void;
  /** What the policy decided for one permission request, including an automatic allow or deny. */
  permission: (title: string, verdict: "allow" | "deny" | "cancelled") => void;
  /** One MCP server handed to the harness, or left out, at session start. */
  mcp: (server: { name: string; result: "started" | "skipped"; reason?: string }) => void;
  /** A stop was asked for this reason. A later `cancelled` stop, or the core exiting, records it. */
  expect: (exit: "timeout" | "stopped") => void;
  end: (result: { stopReason?: string; error?: string }) => void;
};

// Older runs per agent are deleted past this count; a file stops taking updates past this size.
const KEEP_PER_AGENT = 50;
const MAX_BYTES = 2_000_000;
// Stop reason of a turn the core abandoned by exiting. Reads as `stopped`, or `timeout` when one was expected.
const CORE_EXITED = "core_exited";

export function openTranscripts(
  root: string,
  options: {
    redact: <T>(value: T) => T;
    env?: NodeJS.ProcessEnv;
    now?: () => number;
    keep?: number;
    maxBytes?: number;
  },
) {
  const base = path.join(root, ".lilac", "traces", "transcripts");
  const settingsFile = path.join(root, ".lilac", "traces", "transcripts.json");
  const now = options.now ?? Date.now;
  const keep = options.keep ?? KEEP_PER_AGENT;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const live = new Set<Transcript>();
  // Turns that start in the same millisecond still get distinct files.
  let serial = 0;

  /** Saved toggle, else dev builds save and release builds do not. */
  function enabled(): boolean {
    try {
      const saved = JSON.parse(readFileSync(settingsFile, "utf8")) as { on?: unknown };
      if (typeof saved.on === "boolean") return saved.on;
    } catch {}
    return isDev(options.env ?? process.env);
  }

  function setEnabled(on: boolean) {
    mkdirSync(path.dirname(settingsFile), { recursive: true });
    writeFileSync(settingsFile, `${JSON.stringify({ on })}\n`);
    return on;
  }

  /** Delete the oldest runs past `keep`. Run names sort by start time. */
  function prune(folder: string) {
    const runs = readdirSync(folder)
      .filter((name) => name.endsWith(".jsonl"))
      .sort();
    for (const name of runs.slice(0, Math.max(0, runs.length - keep))) rmSync(path.join(folder, name));
  }

  /** Start a transcript for one turn, or nothing while the toggle is off. */
  function begin(start: TranscriptStart): Transcript | undefined {
    if (!enabled()) return undefined;
    const startedAt = now();
    const folder = path.join(base, agentSlug(start.agent));
    mkdirSync(folder, { recursive: true });
    const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, "-");
    const thread = start.thread ? `-${agentSlug(start.thread)}` : "";
    const file = path.join(folder, `${stamp}-${String(++serial).padStart(2, "0")}${thread}.jsonl`);
    let bytes = 0;
    let truncated = false;
    let ended = false;
    let expected: "timeout" | "stopped" | undefined;
    let spawnAt: number | undefined;
    let spawnMs: number | undefined;
    let promptAt: number | undefined;
    let firstTokenMs: number | undefined;
    const tools = new Map<string, { title: string; status: string; at: number; ms?: number }>();

    // Updates and stderr stop at the size cap; start and end lines always go out.
    const write = (line: TranscriptLine, capped = true) => {
      if (capped && truncated) return;
      const text = `${JSON.stringify(options.redact(line))}\n`;
      if (capped && bytes + text.length > maxBytes) {
        truncated = true;
        appendFileSync(file, `${JSON.stringify({ kind: "truncated", t: now(), bytes })}\n`);
        return;
      }
      bytes += text.length;
      appendFileSync(file, text);
    };

    const transcript: Transcript = {
      file,
      phase(phase) {
        if (ended) return;
        const t = now();
        if (phase === "spawn") spawnAt = t;
        if (phase === "ready" && spawnAt !== undefined) spawnMs = t - spawnAt;
        if (phase === "prompt") promptAt = t;
        if (phase === "first_token") {
          if (firstTokenMs !== undefined || promptAt === undefined) return;
          firstTokenMs = t - promptAt;
        }
        write({ kind: "phase", t, phase });
      },
      update(update) {
        if (ended) return;
        const t = now();
        // The first streamed output, of any kind, is the first token.
        if (firstTokenMs === undefined) transcript.phase("first_token");
        // Each tool's own clock: from its call to its completed or failed update.
        if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
          const tool = tools.get(update.toolCallId) ?? { title: "tool", status: "pending", at: t };
          tool.title = update.title || tool.title;
          if (update.status) tool.status = update.status;
          if ((tool.status === "completed" || tool.status === "failed") && tool.ms === undefined)
            tool.ms = t - tool.at;
          tools.set(update.toolCallId, tool);
        }
        write({ kind: "update", t, update });
      },
      stderr(text) {
        if (!ended) write({ kind: "stderr", t: now(), text });
      },
      permission(title, verdict) {
        if (!ended) write({ kind: "permission", t: now(), title, verdict });
      },
      mcp(server) {
        if (!ended) write({ kind: "mcp", t: now(), ...server });
      },
      expect(exit) {
        expected = exit;
      },
      end({ stopReason, error }) {
        if (ended) return;
        ended = true;
        live.delete(transcript);
        const t = now();
        const cut = stopReason === "cancelled" || stopReason === CORE_EXITED;
        const exit: TranscriptExit = error ? "error" : cut ? (expected ?? "stopped") : "finished";
        write(
          {
            kind: "end",
            t,
            exit,
            stopReason,
            error,
            timings: {
              queuedMs: startedAt - start.queuedAt,
              spawnMs,
              firstTokenMs,
              totalMs: t - startedAt,
              tools: [...tools].map(([id, tool]) => ({
                id,
                title: tool.title,
                status: tool.status,
                ms: tool.ms ?? t - tool.at,
              })),
            },
          },
          false,
        );
      },
    };
    write({ kind: "start", t: startedAt, ...start }, false);
    live.add(transcript);
    prune(folder);
    return transcript;
  }

  /** The core is exiting mid-turn: close each open transcript, so it does not read as still running. */
  function closeAll() {
    for (const transcript of [...live]) transcript.end({ stopReason: CORE_EXITED });
  }

  return { begin, enabled, setEnabled, closeAll, folder: base };
}

export type Transcripts = ReturnType<typeof openTranscripts>;
