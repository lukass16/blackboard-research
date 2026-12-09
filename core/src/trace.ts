import { appendFileSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { redact } from "./models/redact.js";
import type { TraceEntry, TraceEvent } from "./protocol.js";

/** The live file, plus one rotated segment (`core.jsonl.1`). A restarted core reads both. */
const DEFAULT_MAX_BYTES = 8_000_000;

/**
 * Append-only log of what agents did; the agent pane renders it live. With a `file` it is also kept on disk
 * (one JSON event per line), so a restarted core, or an app that was away, catches up from `trace/list`.
 * The file stays under `maxBytes`. The segment before that is `file.1`, and older segments are dropped.
 */
export class Trace {
  readonly events: TraceEvent[] = [];
  private readonly listeners = new Set<(event: TraceEvent) => void>();
  // API keys handed to agent processes. They are scrubbed from every event, besides the key shapes.
  private readonly secrets = new Set<string>();
  // Bytes in the live file, and how many events belong to the rotated segment.
  private bytes = 0;
  private archived = 0;
  // Independent of how many events are still loaded, so a rotation does not reuse a seq.
  private nextSeq = 0;

  constructor(
    private readonly file?: string,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    const older = this.readSegment(`${file}.1`);
    const current = this.readSegment(file);
    this.events.push(...older, ...current);
    this.archived = older.length;
    this.bytes = Buffer.byteLength(current.map((event) => `${JSON.stringify(event)}\n`).join(""));
    this.nextSeq = (this.events.at(-1)?.seq ?? -1) + 1;
  }

  /** One segment. A file over the cap keeps its tail, so a huge old log does not load whole. */
  private readSegment(file: string): TraceEvent[] {
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    if (Buffer.byteLength(text) > this.maxBytes) {
      const cut = text.lastIndexOf("\n", text.length - this.maxBytes);
      text = text.slice(cut + 1);
      writeFileSync(file, text);
    }
    const events: TraceEvent[] = [];
    for (const line of text.split("\n")) {
      // A torn last line (the core died mid-write) is skipped, not fatal.
      try {
        if (line) events.push(JSON.parse(line));
      } catch {}
    }
    return events;
  }

  /** The live file filled up: it becomes the one kept segment, and the previous segment goes. */
  private rotate() {
    if (!this.file) return;
    const archived = `${this.file}.1`;
    try {
      unlinkSync(archived);
    } catch {}
    try {
      renameSync(this.file, archived);
    } catch {}
    writeFileSync(this.file, "");
    this.events.splice(0, this.archived);
    this.archived = this.events.length;
    this.bytes = 0;
  }

  /** Register a key so no event can carry it, however an agent echoes it. */
  addSecret(secret: string) {
    this.secrets.add(secret);
  }

  /** A rename keeps the live trace on the new name. The pane refetches `trace/list`. */
  renameAgent(from: string, to: string) {
    if (from === to) return;
    for (const event of this.events) {
      if (event.agent === from) event.agent = to;
      if (event.kind === "delegate" && event.to === from) event.to = to;
    }
    if (!this.file) return;
    try {
      unlinkSync(`${this.file}.1`);
    } catch {}
    const body = this.events.map((event) => `${JSON.stringify(event)}\n`).join("");
    writeFileSync(this.file, body);
    this.archived = 0;
    this.bytes = Buffer.byteLength(body);
    if (this.bytes > this.maxBytes) this.rotate();
  }

  /** Scrub key shapes and every registered key from any value. Saved transcripts use the same scrub. */
  redact<T>(value: T): T {
    return redact(value, this.secrets);
  }

  record(entry: TraceEntry) {
    const event = { ...this.redact(entry), seq: this.nextSeq++, time: Date.now() };
    this.events.push(event);
    if (this.file) {
      const line = `${JSON.stringify(event)}\n`;
      appendFileSync(this.file, line);
      this.bytes += Buffer.byteLength(line);
      if (this.bytes > this.maxBytes) this.rotate();
    }
    for (const listener of this.listeners) listener(event);
  }

  subscribe(listener: (event: TraceEvent) => void) {
    this.listeners.add(listener);
  }
}
