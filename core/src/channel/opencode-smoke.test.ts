import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PROVIDER_KEY_ENV } from "../agents/providers.js";
import { envKeys, fileKeys, Keys } from "../models/keys.js";
import type { RosterMember } from "../protocol.js";
import { ensureRootCommit, openRepo } from "../research/git.js";
import { Trace } from "../trace.js";
import { Channel } from "./engine.js";
import { openChannelSessions } from "./run.js";

/**
 * One real OpenCode turn through the channel, on a cheap OpenRouter model.
 * CI skips it. Run with `LILAC_OPENROUTER_SMOKE=1` and `OPENROUTER_API_KEY` or the app key file.
 * The prompt is a single word so the turn stays under a few cents.
 */
const CHEAP_MODEL = process.env.LILAC_OPENROUTER_SMOKE_MODEL || "openai/gpt-oss-20b";

test("Numerics answers through OpenCode on OpenRouter", {
  skip: process.env.LILAC_OPENROUTER_SMOKE !== "1",
  timeout: 180_000,
}, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-opencode-"));
  const trace = new Trace();
  const sessions = openChannelSessions({
    demo: false,
    trace,
    env: Object.fromEntries(
      Object.entries(process.env).filter((pair): pair is [string, string] => typeof pair[1] === "string"),
    ),
    keys: new Keys([envKeys((provider) => PROVIDER_KEY_ENV[provider]), fileKeys()]),
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  const numerics: RosterMember = {
    name: "Numerics",
    role: "Numerics",
    harness: "opencode",
    provider: "openrouter",
    model: CHEAP_MODEL,
    effort: "low",
    color: "#9cbe9a",
    coordinator: true,
  };
  try {
    const repo = await openRepo(dir);
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    await ensureRootCommit(repo, "init");
    const channel = new Channel({
      roster: [numerics],
      trace,
      readSummary: async () => "notes",
      cwd: async () => repo.root,
      run: (turn) => sessions.run(turn),
      emit: () => {},
    });
    channel.send("Reply with the single word pong and nothing else.");
    await channel.settled();
    const text = channel
      .history()
      .map((message) => message.text)
      .join("\n");
    const shown = text.replace(/sk-or-[A-Za-z0-9_-]+/g, "[key]");
    assert.match(shown, /pong/i);
  } finally {
    await sessions.close();
    await rm(dir, { recursive: true, force: true });
  }
});
