import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, writeFile } from "node:fs/promises";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

/** Built-in ACP agent that streams the prompt back word by word; exercises the ACP path with no model or API key. */

/** A prompt `! command` runs through `$SHELL`, as real agents do, so it gets the project Python and the sandbox. */
function runSessionCommand(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.SHELL || "/bin/sh", ["-c", command], {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trimEnd());
      else reject(new Error((stderr || stdout).trim() || `command exited ${code}`));
    });
  });
}

type ScriptedTask = { subagent_type: string; description: string; prompt: string };

/** `task {"subagent_type","description","prompt"}`. Anything else is a normal echo. */
function scriptedTask(text: string): ScriptedTask | undefined {
  if (!text.startsWith("task ")) return undefined;
  try {
    const value = JSON.parse(text.slice(5)) as Partial<ScriptedTask>;
    if (value.subagent_type && value.description && value.prompt)
      return { subagent_type: value.subagent_type, description: value.description, prompt: value.prompt };
  } catch {
    // Not a task. Fall through and echo the text.
  }
  return undefined;
}

/** One Explore-style subagent: the Task call, one child tool, its report, then the call completes. */
async function streamScriptedTask(notify: (update: acp.SessionUpdate) => Promise<void>, task: ScriptedTask) {
  const claude = (toolName: string, parentToolUseId?: string) => ({
    claudeCode: { toolName, ...(parentToolUseId ? { parentToolUseId } : {}) },
  });
  await notify({
    sessionUpdate: "tool_call",
    toolCallId: "task-1",
    title: "Task",
    kind: "think",
    status: "pending",
    rawInput: {},
    _meta: claude("Task"),
  });
  await notify({
    sessionUpdate: "tool_call_update",
    toolCallId: "task-1",
    title: task.description,
    kind: "think",
    status: "in_progress",
    rawInput: task,
    _meta: claude("Task"),
  });
  await notify({
    sessionUpdate: "tool_call",
    toolCallId: "read-1",
    title: "Read README",
    kind: "read",
    status: "completed",
    _meta: claude("Read", "task-1"),
  });
  await notify({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Found three files." },
    _meta: { claudeCode: { parentToolUseId: "task-1" } },
  });
  await notify({
    sessionUpdate: "tool_call_update",
    toolCallId: "task-1",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "Found three files." } }],
    _meta: claude("Task"),
  });
}

// `session/cancel` ends the prompt early so Stop does not wait out the rest of the echo.
const cancelled = new Set<string>();

acp
  .agent({ name: "echo" })
  .onNotification("session/cancel", ({ params }) => {
    cancelled.add(params.sessionId);
  })
  .onRequest("initialize", () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    // Accept the project map as an embedded resource, and do not repeat it.
    // HTTP and SSE are off unless a test asks for them, matching an agent that did not advertise.
    agentCapabilities: {
      promptCapabilities: { embeddedContext: true },
      // A test opts in. Real Claude and Codex advertise this themselves.
      ...(process.env.LILAC_ECHO_EXTRA_DIRS === "1"
        ? { sessionCapabilities: { additionalDirectories: {} } }
        : {}),
      ...(process.env.LILAC_ECHO_MCP_HTTP === "1" || process.env.LILAC_ECHO_MCP_SSE === "1"
        ? {
            mcpCapabilities: {
              http: process.env.LILAC_ECHO_MCP_HTTP === "1",
              sse: process.env.LILAC_ECHO_MCP_SSE === "1",
            },
          }
        : {}),
    },
  }))
  .onRequest("session/new", async ({ params }) => {
    // Test hook: the MCP servers this process was actually given, after capability filtering.
    if (process.env.LILAC_ECHO_MCP)
      await writeFile(process.env.LILAC_ECHO_MCP, JSON.stringify(params.mcpServers ?? []));
    // Test hook: the session meta lilac sent, including Claude's systemPrompt.append.
    if (process.env.LILAC_ECHO_META)
      await writeFile(process.env.LILAC_ECHO_META, JSON.stringify(params._meta ?? null));
    if (process.env.LILAC_ECHO_NEW) {
      const meta = params._meta as { additionalRoots?: string[] } | null | undefined;
      await writeFile(
        process.env.LILAC_ECHO_NEW,
        JSON.stringify({
          additionalDirectories: params.additionalDirectories ?? null,
          additionalRoots: meta?.additionalRoots ?? null,
        }),
      );
    }
    if (process.env.LILAC_ECHO_SESSIONS) await appendFile(process.env.LILAC_ECHO_SESSIONS, "new\n");
    // Test hook: the working directory and any directory-link targets sent with the session.
    if (process.env.LILAC_ECHO_DIRS)
      await writeFile(
        process.env.LILAC_ECHO_DIRS,
        JSON.stringify({ cwd: params.cwd, additionalDirectories: params.additionalDirectories ?? [] }),
      );
    // Codex reads this env before the client calls session/set_mode.
    if (process.env.LILAC_ECHO_INITIAL)
      await writeFile(process.env.LILAC_ECHO_INITIAL, process.env.INITIAL_AGENT_MODE ?? "");
    const advertised = process.env.LILAC_ECHO_MODES?.split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    return {
      sessionId: randomUUID(),
      // Empty means this harness advertises no modes, so the client must not call set_mode.
      ...(advertised && advertised.length > 0
        ? {
            modes: {
              currentModeId: advertised[0] ?? "default",
              availableModes: advertised.map((id) => ({ id, name: id })),
            },
          }
        : {}),
    };
  })
  .onRequest("session/set_mode", async ({ params }) => {
    if (process.env.LILAC_ECHO_MODE) await writeFile(process.env.LILAC_ECHO_MODE, params.modeId);
    return {};
  })
  .onRequest("session/prompt", async ({ params, client }) => {
    // Test hook: the blocks this agent was sent, including the project map.
    if (process.env.LILAC_ECHO_LOG)
      await writeFile(process.env.LILAC_ECHO_LOG, JSON.stringify(params.prompt));
    // Test hook: the credentials this process actually received, after plan-login omission.
    if (process.env.LILAC_ECHO_ENV) {
      const names = [
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "OPENAI_API_KEY",
        "CODEX_API_KEY",
        "DEFAULT_AUTH_REQUEST",
        "OPENCODE_CONFIG_CONTENT",
        "INITIAL_AGENT_MODE",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
      ] as const;
      const seen = Object.fromEntries(names.map((name) => [name, process.env[name] ?? null]));
      await writeFile(process.env.LILAC_ECHO_ENV, JSON.stringify(seen));
    }
    // Test hook: profile config on this process (CODEX_CONFIG, OPENCODE_CONFIG_CONTENT).
    if (process.env.LILAC_ECHO_CONFIG)
      await writeFile(
        process.env.LILAC_ECHO_CONFIG,
        JSON.stringify({
          CODEX_CONFIG: process.env.CODEX_CONFIG ?? null,
          OPENCODE_CONFIG_CONTENT: process.env.OPENCODE_CONFIG_CONTENT ?? null,
        }),
      );
    const text = params.prompt.map((block) => (block.type === "text" ? block.text : "")).join("");
    // `permit <title>` narrates, then asks to run that tool. A refusal is the channel's to report.
    if (text.startsWith("permit ")) {
      const [head, ...rest] = text.slice("permit ".length).split("\n");
      const title = head?.trim() || "tool";
      await client.notify("session/update", {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: rest.join("\n") || "I did the work." },
        },
      });
      await client.request("session/request_permission", {
        sessionId: params.sessionId,
        toolCall: { toolCallId: "permit-1", title, kind: "execute", status: "pending" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Deny", kind: "reject_once" },
        ],
      });
      return { stopReason: "end_turn" };
    }
    // Test hook: ask the client to write a file, so Ask and Plan can refuse it.
    if (text.startsWith("write ")) {
      await client.request("fs/write_text_file", {
        sessionId: params.sessionId,
        path: text.slice("write ".length).trim(),
        content: "edited\n",
      });
      return { stopReason: "end_turn" };
    }
    const notify = (update: acp.SessionUpdate) =>
      client.notify("session/update", { sessionId: params.sessionId, update });
    // `task {json}` streams one subagent the way Claude Code does, so the tree can be tried with no model.
    const task = scriptedTask(text);
    if (task) {
      await streamScriptedTask(notify, task);
      await notify({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
      return { stopReason: "end_turn" };
    }
    // `!` runs the command. Any other prompt is echoed, which is the path with no model.
    if (cancelled.delete(params.sessionId)) return { stopReason: "cancelled" };
    const reply = text.startsWith("! ") ? await runSessionCommand(text.slice(2).trim()) : text;
    for (const word of reply.split(/(?<=\s)/)) {
      if (cancelled.delete(params.sessionId)) return { stopReason: "cancelled" };
      await client.notify("session/update", {
        sessionId: params.sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: word } },
      });
    }
    return { stopReason: "end_turn" };
  })
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream));
