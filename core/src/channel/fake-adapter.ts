import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, writeFile } from "node:fs/promises";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

/**
 * ACP stand-in for the channel end-to-end test. No model and no key.
 * The reply comes from the last `Name: text` block, so the rules page in the first prompt is not a mention.
 */

const SPEAKERS = ["user", "Lead", "Theory", "Numerics"] as const;

function lastTurn(prompt: string): { from: string; text: string } | undefined {
  const blocks = prompt.split(/\n\n/);
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index] ?? "";
    const speaker = SPEAKERS.find((name) => block.startsWith(`${name}: `));
    if (speaker) return { from: speaker, text: block.slice(speaker.length + 2) };
  }
  return undefined;
}

/** What this member says. `hold` waits until the test releases the lane. */
function scriptedReply(name: string, turn: { from: string; text: string }): string | "hold" {
  const { from, text } = turn;
  if (name === "Lead" && from === "user" && text === "status") return "all quiet";
  if (name === "Lead" && from === "user" && text === "check the bound") {
    return "@Theory\nDerive it.\ndone-when: NOTES.md states it.";
  }
  if (name === "Lead" && from === "user" && text === "hold") return "hold";
  if (name === "Lead" && from === "user" && text === "second") return "ran second";
  if (name === "Theory" && text.includes("Derive it.")) return "@Lead\nThe bound holds.";
  if (name === "Theory" && text.includes("ask numerics")) return "@Numerics\nnope";
  if (text.includes("ping") || text === "loop") {
    return name === "Lead" ? "@Theory\nping" : "@Lead\nping";
  }
  if (name === "Lead" && text.includes("@Numerics")) return "dropped";
  if (name === "Lead" && from === "Theory") return "The bound holds.";
  return `unexpected ${name} from ${from}: ${text}`;
}

async function hold(dir: string, name: string) {
  const release = `${dir}/${name}.release`;
  await writeFile(`${dir}/${name}.holding`, "1");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (existsSync(release)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${name} held the lane for 20s`);
}

const name = process.env.LILAC_FAKE_NAME ?? "unknown";
const dir = process.env.LILAC_FAKE_DIR;

acp
  .agent({ name: "lilac-fake" })
  .onRequest("initialize", () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: { promptCapabilities: { embeddedContext: true } },
  }))
  .onRequest("session/new", async ({ params }) => {
    if (dir) await appendFile(`${dir}/sessions`, `${name}\t${params.cwd}\n`);
    return { sessionId: randomUUID() };
  })
  .onRequest("session/prompt", async ({ params, client }) => {
    const prompt = params.prompt.map((block) => (block.type === "text" ? block.text : "")).join("");
    const turn = lastTurn(prompt) ?? { from: "", text: "" };
    if (dir)
      await appendFile(`${dir}/turns`, `${name}\t${turn.from}\t${turn.text.replaceAll("\n", "\\n")}\n`);
    const scripted = scriptedReply(name, turn);
    let reply = scripted;
    if (scripted === "hold") {
      if (!dir) throw new Error("LILAC_FAKE_DIR is required to hold a lane");
      await hold(dir, name);
      reply = "held";
    }
    await client.notify("session/update", {
      sessionId: params.sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } },
    });
    return { stopReason: "end_turn" };
  })
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream));
