import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActivityPanel } from "./activity-panel";
import { AppContext, type AppData } from "./app-context";
import { ChatView } from "./ChatView";
import { Composer } from "./Composer";
import {
  filesForPrompt,
  formatBytes,
  relativeTime,
  rememberAttachments,
  tracedPrompt,
  typeBadge,
} from "./chat";
import { AttachmentCard, DiffChip, ToolRow, toolCallLabel } from "./chat-rows";
import { buildTranscript } from "./transcript";
import type { WindowParams } from "./windows";

function appWith(openWindow: (params: WindowParams) => void = () => {}): AppData {
  return {
    project: "demo",
    experimental: false,
    agents: ["opencode"],
    roster: [],
    focusedAgent: "opencode",
    addressees: ["opencode"],
    selectAddressees: () => {},
    turns: [],
    trace: [],
    channelMessages: [],
    agentNodes: [],
    runs: [],
    tasks: [],
    proposals: [],
    skills: [],
    agentProposals: [],
    answerProposal: async () => {},
    reviews: {},
    resolveReview: () => {},
    talkTo: () => {},
    openThread: () => {},
    openActivity: () => {},
    activities: [],
    artefacts: [],
    newAgent: () => {},
    openWindow,
    openArtefact: () => {},
    closeArtefact: () => {},
    openFile: () => {},
    closeTab: () => {},
    openRun: () => {},
    openQuestion: () => {},
    openReference: () => {},
    resetLayout: () => {},
  };
}

/** Render the chat inside the app context and keep the element tree so a test can fire a click. */
function renderChat(
  props: Parameters<typeof ChatView>[0],
  openWindow?: (params: WindowParams) => void,
  click?: (tree: ReactNode) => void,
) {
  let tree: ReactNode = null;
  // biome-ignore lint/correctness/noComponentHookFactories: the test renders once and keeps the element tree
  function Capture() {
    tree = ChatView(props);
    click?.(tree);
    return tree;
  }
  const html = renderToStaticMarkup(
    <AppContext value={appWith(openWindow)}>
      <Capture />
    </AppContext>,
  );
  return { html, tree };
}

test("a file card reads as a type, a name, and a size", () => {
  assert.equal(typeBadge("report.pdf"), "PDF");
  assert.equal(typeBadge("notes"), "FILE");
  assert.equal(formatBytes(Math.round(1.1 * 1024 * 1024)), "1.1MB");
  assert.equal(formatBytes(400), "400B");
  assert.equal(relativeTime(1_000, 1_000 + 2 * 60 * 60 * 1000), "2 hours ago");
});

test("attachments follow the prompt the trace stores, including a repeated send", () => {
  assert.equal(tracedPrompt("@claude check the pdf"), "check the pdf");
  assert.equal(tracedPrompt("check the pdf"), "check the pdf");
  const once = rememberAttachments({}, "check the pdf", [{ name: "a.pdf", bytes: 10, path: "a.pdf" }]);
  const twice = rememberAttachments(once, "check the pdf", [{ name: "b.md", bytes: 20, path: "b.md" }]);
  assert.equal(filesForPrompt(twice, "check the pdf", 0)[0]?.name, "a.pdf");
  assert.equal(filesForPrompt(twice, "check the pdf", 1)[0]?.name, "b.md");
  assert.deepEqual(filesForPrompt(twice, "other", 0), []);
});

test("a tool call reads as Name(arg), and a sentence stays a sentence", () => {
  assert.equal(toolCallLabel("Read: src/fit.py"), "Read(src/fit.py)");
  assert.equal(
    toolCallLabel("Checked PDF is newer than its sources"),
    "Checked PDF is newer than its sources",
  );
  assert.equal(toolCallLabel("Run fit: python fit.py"), "Run fit: python fit.py");
});

test("a tool row is one line until it is opened", () => {
  const closed = renderToStaticMarkup(
    <ToolRow
      label="Checked PDF is newer than its sources"
      body="The timestamp is later."
      open={false}
      onToggle={() => {}}
    />,
  );
  assert.match(closed, /Checked PDF is newer than its sources/);
  assert.equal(closed.includes("The timestamp is later."), false);
  assert.match(closed, /aria-expanded="false"/);
  const open = renderToStaticMarkup(
    <ToolRow
      label="Checked PDF is newer than its sources"
      body="The timestamp is later."
      open
      onToggle={() => {}}
    />,
  );
  assert.match(open, /The timestamp is later\./);
  let toggled = false;
  clickClass(
    ToolRow({
      label: "Checked PDF is newer than its sources",
      body: "detail",
      open: false,
      onToggle: () => {
        toggled = true;
      },
    }),
    "tool-row-line",
  );
  assert.equal(toggled, true);
});

test("a diff chip names the file and the line counts, and opens that path", () => {
  const html = renderToStaticMarkup(
    <DiffChip path="notes/finding.md" added={151} removed={124} onOpenDiff={() => {}} />,
  );
  assert.match(html, /finding\.md/);
  assert.match(html, /\+151/);
  assert.match(html, /-124/);
  assert.equal(html.includes("chat-prompt"), false);
  let opened = "";
  clickClass(
    DiffChip({
      path: "notes/finding.md",
      added: 151,
      removed: 124,
      onOpenDiff: (path) => {
        opened = path;
      },
    }),
    "diff-chip",
  );
  assert.equal(opened, "notes/finding.md");
});

test("an attachment card shows the badge, the name, and the size, and opens its path", () => {
  const file = { name: "report.pdf", path: "notes/report.pdf", bytes: Math.round(1.1 * 1024 * 1024) };
  const html = renderToStaticMarkup(<AttachmentCard file={file} onOpen={() => {}} />);
  assert.match(html, /PDF/);
  assert.match(html, /report\.pdf/);
  assert.match(html, /1\.1MB/);
  let opened = "";
  clickClass(
    AttachmentCard({
      file,
      onOpen: (path) => {
        opened = path;
      },
    }),
    "attach-card-open",
  );
  assert.equal(opened, "notes/report.pdf");
});

test("the channel shows who a line is for, and who is still working", () => {
  const { html } = renderChat({
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
      { name: "Theory", role: "Theory", harness: "codex", color: "#7f9fcf", coordinator: false },
    ],
    channel: {
      messages: [
        { id: "u", from: "user", to: "Theory", kind: "say", text: "See src/fit.py.", time: 1 },
        { id: "m", from: "Lead", to: "user", kind: "say", text: "Theory has it.", time: 1 },
      ],
      queue: {},
    },
    trace: [{ seq: 1, time: 1, agent: "Theory", kind: "prompt", text: "derive it" }],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /channel-chat/);
  assert.match(html, /channel-msg/);
  assert.match(html, /channel-dot/);
  assert.match(html, /--agent-color:var\(--accent\)/);
  assert.match(html, /channel-name">Lead<\/span><span class="lead-badge">lead<\/span>/);
  assert.match(
    html,
    /title="Recipients: @Theory">to <span><span class="channel-chip" style="--to-color:var\(--blue\)">@Theory<\/span>/,
  );
  assert.match(html, /src\/fit\.py/);
  assert.match(html, /Thinking…/);
  assert.equal(html.includes("channel-code"), false);
});

test("a working agent shows the tool it is on, and stop is a button", () => {
  const { html } = renderChat({
    members: [{ name: "echo", role: "Echo", harness: "claude-code", color: "#fff", coordinator: true }],
    channel: {
      messages: [{ id: "m", from: "user", to: "echo", kind: "say", text: "go", time: 1 }],
      queue: {},
    },
    trace: [
      { seq: 0, time: 1, agent: "echo", kind: "prompt", text: "go" },
      {
        seq: 1,
        time: 2,
        agent: "echo",
        kind: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t",
          title: "Read",
          kind: "read",
          status: "in_progress",
          rawInput: { file_path: "paper.pdf" },
        },
      },
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /Reading paper\.pdf/);
  assert.equal(html.includes("is working"), false);

  let stopped = false;
  const panel = ActivityPanel({
    activity: {
      agent: "echo",
      startedAt: 0,
      phaseAt: 0,
      task: "read the paper",
      phase: { kind: "tool", label: "Reading paper.pdf…" },
      tools: [{ id: "t", label: "Reading paper.pdf…", status: "in_progress" }],
      files: ["papers/paper.pdf"],
      subagents: [{ id: "s", type: "Explore", description: "Survey", status: "running" }],
    },
    now: 1_000,
    onClose: () => {},
    onStop: () => {
      stopped = true;
    },
  });
  const panelHtml = renderToStaticMarkup(panel);
  assert.match(panelHtml, /read the paper/);
  assert.match(panelHtml, /paper\.pdf/);
  assert.match(panelHtml, /Explore/);
  clickClass(panel, "activity-stop");
  assert.equal(stopped, true);
});

test("a project path in a channel line opens that file", () => {
  const opened: WindowParams[] = [];
  const { html } = renderChat(
    {
      members: [
        { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
      ],
      channel: {
        messages: [{ id: "m", from: "Lead", to: "user", kind: "say", text: "Updated src/fit.py.", time: 1 }],
        queue: {},
      },
      trace: [],
      notices: [],
      runs: [],
      onInspect: (target) =>
        opened.push(target.kind === "file" ? { kind: "file", path: target.path } : { kind: "terminal" }),
    },
    (params) => opened.push(params),
    (view) => clickClass(view, "chat-ref"),
  );
  assert.match(html, /src\/fit\.py/);
  assert.deepEqual(opened, [{ kind: "file", path: "src/fit.py" }]);
});

test("a research record in the channel stays plain text until Experimental is on", () => {
  const { html } = renderChat({
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    channel: {
      messages: [
        { id: "m", from: "Lead", to: "user", kind: "say", text: "See finding:f1 and src/fit.py.", time: 1 },
      ],
      queue: {},
    },
    trace: [],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  // The finding id stays readable, and only the file is a button.
  assert.match(html, /<span>f1<\/span>/);
  assert.equal((html.match(/class="chat-ref"/g) ?? []).length, 1);
});

test("a long user line keeps the addressee off the prose, and a worker reply is not the lead", () => {
  const { html } = renderChat({
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
      { name: "Theory", role: "Theory", harness: "codex", color: "#7f9fcf", coordinator: false },
    ],
    channel: {
      messages: [
        {
          id: "u",
          from: "user",
          to: "Lead",
          kind: "say",
          text: "How should we discretize the envelope of the nonlinear oscillator? I want a scheme that stays stable when the amplitude grows.",
          time: 1,
        },
        {
          id: "s",
          from: "user",
          to: "Lead",
          kind: "say",
          text: "y",
          time: 2,
        },
        {
          id: "w",
          from: "Theory",
          to: "user",
          kind: "say",
          text: "The step stays under 2/γ.",
          time: 3,
        },
      ],
      queue: { Lead: 1 },
    },
    trace: [{ seq: 1, time: 0, agent: "Lead", kind: "permission", id: "p1", title: "Edit NOTES.md" }],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  const bodies = html.split('class="channel-user"').slice(1);
  assert.equal(bodies.length, 2);
  for (const body of bodies) {
    const proseAt = body.indexOf('class="channel-prose"');
    assert.ok(proseAt >= 0);
    assert.equal(body.slice(proseAt, body.indexOf("</div>", proseAt)).includes("to @Lead"), false);
  }
  assert.match(html, /title="Recipients: @Lead"/);
  assert.match(html, /channel-msg[^>]*--agent-color:var\(--blue\)/);
  assert.match(html, /Theory/);
  assert.equal(html.includes("lead-badge"), false);
  const queueAt = html.indexOf("Queued for @Lead");
  const approvalAt = html.indexOf("Edit NOTES.md");
  assert.ok(queueAt >= 0 && approvalAt > queueAt);
});

test("chat paints cards, with the lead badge and button approvals", () => {
  const calls: unknown[] = [];
  const core = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      return null;
    },
    on: () => () => {},
  };
  const { html } = renderChat(
    {
      core: core as never,
      members: [
        { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
        { name: "Theory", role: "Theory", harness: "codex", color: "#7f9fcf", coordinator: false },
      ],
      channel: {
        messages: [
          { id: "u", from: "user", to: "Lead", kind: "say", text: "How should we discretize?", time: 1 },
          {
            id: "m",
            from: "Lead",
            to: "user",
            kind: "say",
            text: "keep the step\n\n- write the **bound**",
            time: 2,
          },
          { id: "w", from: "Theory", to: "user", kind: "say", text: "The step stays under 2/γ.", time: 3 },
        ],
        queue: { Lead: 1 },
      },
      trace: [
        { seq: 0, time: 1, agent: "Theory", kind: "prompt", text: "derive it" },
        {
          seq: 1,
          time: 2,
          agent: "Theory",
          kind: "update",
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t",
            title: "Read",
            kind: "read",
            status: "in_progress",
            rawInput: { file_path: "paper.pdf" },
          },
        },
        { seq: 2, time: 3, agent: "Lead", kind: "permission", id: "p1", title: "Edit NOTES.md" },
      ],
      notices: [],
      runs: [],
      onInspect: () => {},
    },
    undefined,
    (tree) => clickText(tree, "Approve"),
  );
  assert.match(html, /channel-chat/);
  assert.match(html, /channel-outgoing/);
  assert.match(html, /channel-user/);
  assert.match(html, /channel-msg/);
  assert.match(html, /channel-dot/);
  assert.match(html, /class="lead-badge"/);
  assert.match(html, /--agent-color:var\(--accent\)/);
  assert.match(html, /<strong>bound<\/strong>/);
  assert.match(html, /Reading paper\.pdf/);
  assert.match(html, /Queued for @Lead/);
  assert.match(html, /channel-actions-chip/);
  assert.match(html, /Actions · 1/);
  assert.equal(html.includes("tool-card"), false);
  assert.match(html, />Approve/);
  assert.match(html, />Deny/);
  assert.match(html, />Always/);
  assert.equal(html.includes("channel-prompt"), false);
  assert.equal(html.includes("channel-userline"), false);
  assert.equal(html.includes("[y] allow"), false);
  assert.deepEqual(calls, [{ method: "permission/respond", params: { id: "p1", allow: true } }]);
});

test("chat hides tool cards behind an actions chip until expanded", () => {
  const { html } = renderChat({
    showActionsDefault: false,
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    channel: {
      messages: [{ id: "m", from: "Lead", to: "user", kind: "say", text: "Done.", time: 2 }],
      queue: {},
    },
    trace: [
      { seq: 1, time: 1, agent: "Lead", kind: "prompt", text: "go" },
      {
        seq: 2,
        time: 2,
        agent: "Lead",
        kind: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "Bash",
          status: "completed",
          rawInput: { command: "ls -la" },
        },
      },
      {
        seq: 3,
        time: 3,
        agent: "Lead",
        kind: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t2",
          title: "Bash",
          status: "failed",
          rawInput: { command: "rm -rf /" },
        },
      },
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /Actions · 2/);
  assert.match(html, /channel-actions-error/);
  assert.equal(html.includes("tool-card"), false);
  assert.equal(html.includes("ls -la"), false);
});

test("a stopped turn labels its actions chip with how long it worked", () => {
  const { html } = renderChat({
    showActionsDefault: false,
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    channel: {
      messages: [{ id: "m", from: "Lead", to: "user", kind: "say", text: "Done.", time: 20_000 }],
      queue: {},
    },
    trace: [
      { seq: 1, time: 5_000, agent: "Lead", kind: "prompt", text: "go" },
      {
        seq: 2,
        time: 6_000,
        agent: "Lead",
        kind: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "Bash",
          status: "completed",
          rawInput: { command: "ls" },
        },
      },
      { seq: 3, time: 20_000, agent: "Lead", kind: "stop", stopReason: "end_turn" },
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /Worked 15s/);
  assert.equal(html.includes("Actions ·"), false);
});

test("the Worked row offers the saved transcript path", () => {
  const { html } = renderChat({
    showActionsDefault: false,
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    channel: {
      messages: [{ id: "m", from: "Lead", to: "user", kind: "say", text: "Done.", time: 20_000 }],
      queue: {},
    },
    trace: [
      { seq: 1, time: 5_000, agent: "Lead", kind: "prompt", text: "go" },
      {
        seq: 2,
        time: 5_100,
        agent: "Lead",
        kind: "transcript",
        file: "/work/.lilac/traces/transcripts/lead/run.jsonl",
      },
      { seq: 3, time: 20_000, agent: "Lead", kind: "stop", stopReason: "end_turn" },
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /Worked 15s/);
  assert.match(html, /Copy transcript path/);
});

test("a new turn's actions do not pile onto the agent's previous reply", () => {
  const tool = (seq: number, time: number, id: string) => ({
    seq,
    time,
    agent: "Lead",
    kind: "update" as const,
    update: {
      sessionUpdate: "tool_call" as const,
      toolCallId: id,
      title: "Bash",
      status: "completed" as const,
      rawInput: { command: "ls" },
    },
  });
  const { html } = renderChat({
    showActionsDefault: false,
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    // Lead replied at 20s, then a second turn started at 30s and is still running.
    channel: {
      messages: [{ id: "m", from: "Lead", to: "user", kind: "say", text: "Done.", time: 20_000 }],
      queue: {},
    },
    trace: [
      { seq: 1, time: 5_000, agent: "Lead", kind: "prompt", text: "go" },
      tool(2, 6_000, "t1"),
      { seq: 3, time: 20_000, agent: "Lead", kind: "stop", stopReason: "end_turn" },
      { seq: 4, time: 30_000, agent: "Lead", kind: "prompt", text: "again" },
      tool(5, 31_000, "t2"),
      tool(6, 32_000, "t3"),
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  // Only the first turn's one action belongs to the old reply.
  assert.match(html, /Worked 15s/);
  assert.equal(html.includes("Actions · 3"), false);
});

test("show actions by default expands tool cards in chat", () => {
  const { html } = renderChat({
    showActionsDefault: true,
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    channel: {
      messages: [{ id: "m", from: "Lead", to: "user", kind: "say", text: "Done.", time: 2 }],
      queue: {},
    },
    trace: [
      { seq: 1, time: 1, agent: "Lead", kind: "prompt", text: "go" },
      {
        seq: 2,
        time: 2,
        agent: "Lead",
        kind: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "Bash",
          status: "completed",
          rawInput: { command: "cd /tmp" },
        },
      },
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /tool-row/);
  assert.match(html, /cd \/tmp/);
});

test("a permission row can always-allow the action", () => {
  const calls: unknown[] = [];
  const core = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      return null;
    },
    on: () => () => {},
  };
  const { html } = renderChat(
    {
      core: core as never,
      members: [],
      channel: { messages: [], queue: {} },
      trace: [{ seq: 1, time: 0, agent: "Lead", kind: "permission", id: "p1", title: "Edit NOTES.md" }],
      notices: [],
      runs: [],
      onInspect: () => {},
    },
    undefined,
    (tree) => clickText(tree, "Always"),
  );
  assert.match(html, />Approve/);
  assert.match(html, />Deny/);
  assert.match(html, />Always/);
  assert.deepEqual(calls, [
    { method: "permission/respond", params: { id: "p1", allow: true, always: true } },
  ]);
});

test("an agent line is a marker and a name, and markdown is not raw dashes", () => {
  const path = "src/experiments/oscillator/runs/2024/final/fit.py";
  const { html } = renderChat({
    members: [
      { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
    ],
    channel: {
      messages: [
        {
          id: "m",
          from: "Lead",
          to: "user",
          kind: "say",
          text: `current state.Ready to start!\n\n- keep the step\n- write the **bound**\n\nSee ${path}.`,
          time: Date.now() - 60_000,
        },
      ],
      queue: {},
    },
    trace: [
      { seq: 1, time: 1, agent: "Lead", kind: "prompt", text: "go" },
      {
        seq: 2,
        time: 2,
        agent: "Lead",
        kind: "update",
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "checking the bound" },
        },
      },
    ],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /class="channel-who"/);
  assert.match(html, /class="channel-dot"/);
  assert.match(html, /class="channel-name"/);
  assert.match(html, /class="lead-badge"/);
  assert.equal(html.includes("Coordinator"), false);
  assert.equal(html.includes("Claude Code"), false);
  assert.match(html, /1 minute ago/);
  assert.match(html, /<ul>/);
  assert.match(html, /<strong>bound<\/strong>/);
  assert.equal(html.includes("current state.Ready"), false);
  assert.equal(html.includes("checking the bound"), false);
  assert.match(html, /Actions · 1/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /title="src\/experiments\/oscillator\/runs\/2024\/final\/fit\.py"/);
  assert.match(html, /…/);
});

test("the composer is a pill with send inside and a mode line", () => {
  const html = renderToStaticMarkup(
    <Composer
      members={[
        {
          name: "Lead",
          role: "Coordinator",
          harness: "claude-code",
          model: "claude-haiku-4-5",
          color: "#a89bcc",
          coordinator: true,
        },
      ]}
      onAgentsAdded={() => {}}
    />,
  );
  assert.match(html, /composer-box[\s\S]*aria-label="Send"[\s\S]*composer-status/);
  assert.match(html, /aria-label="Permission mode"/);
  assert.match(html, /mode-dot/);
  assert.match(html, />Ask</);
  assert.match(html, />Plan</);
  assert.match(html, />Agent</);
  assert.equal(html.includes("Accept edits"), false);
  assert.equal(html.includes('aria-label="Model"'), false);
  assert.equal(html.includes('aria-label="Effort"'), false);
  assert.equal(html.includes("Qwen3 Coder"), false);
  assert.match(html, /Message the channel \(@ to mention\) · (Ctrl\+L|⌘L) adds selection/);
  assert.equal(html.includes("@ at the start of a line"), false);
  assert.match(
    html,
    /aria-label="Attach files"[\s\S]*aria-label="Permission mode"[\s\S]*composer-addressees[\s\S]*to Lead/,
  );
  assert.match(html, /title="Recipients: @Lead"/);
  assert.equal(html.includes("composer-to-remove"), false);
  assert.match(html, /class="composer-to is-lead"/);
  assert.match(html, />to Lead</);
  assert.match(html, /lead-badge/);
  assert.match(html, /aria-label="Attach files"/);
  assert.equal(html.includes('aria-label="Agent"'), false);
  assert.equal(html.includes('aria-label="Mode"'), false);
});

test("the addressee chips and tooltip name exactly who will receive the draft", () => {
  const members = [
    {
      name: "Lead",
      role: "Coordinator",
      harness: "claude-code" as const,
      color: "#a89bcc",
      coordinator: true,
    },
    { name: "Theory", role: "Theory", harness: "codex" as const, color: "#7f9fcf", coordinator: false },
  ];
  const theory = renderToStaticMarkup(
    <Composer members={members} addressees={["Theory"]} onAgentsAdded={() => {}} />,
  );
  assert.match(theory, /title="Recipients: @Theory"/);
  assert.match(theory, />to Theory</);
  assert.equal(theory.includes(">to Lead<"), false);

  const both = renderToStaticMarkup(
    <Composer members={members} addressees={["Lead", "Theory"]} onAgentsAdded={() => {}} />,
  );
  assert.match(both, /title="Recipients: @Lead, @Theory"/);
  assert.match(both, />to Lead</);
  assert.match(both, />to Theory</);
});

test("the composer addresses the channel, not a picked agent", () => {
  const html = renderToStaticMarkup(
    <Composer
      members={[
        { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
      ]}
      onAgentsAdded={() => {}}
    />,
  );
  assert.match(html, /Message the channel \(@ to mention\)/);
  assert.match(html, /aria-label="Permission mode"/);
  assert.match(html, /data-level="full"/);
  assert.match(html, /Permissions:/);
  assert.match(html, /aria-label="Permissions"/);
  assert.match(html, /Default: agents ask before risky actions/);
  assert.match(html, />Ask</);
  assert.match(html, />Plan</);
  assert.match(html, />Agent</);
  assert.equal(html.includes('aria-label="Agent"'), false);
});

test("with no agent the composer offers Blackboard", () => {
  const html = renderToStaticMarkup(<Composer members={[]} onAgentsAdded={() => {}} />);
  assert.match(html, /Add Blackboard/);
  assert.equal(html.includes("OpenCode"), false);
  assert.equal(html.includes("Claude"), false);
  assert.equal(html.includes("Codex"), false);
  assert.match(html, /No agent yet/);
  assert.equal(html.includes('aria-label="Agent"'), false);
});

function clickText(node: ReactNode, label: string) {
  if (Array.isArray(node)) {
    for (const child of node) clickText(child, label);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as { onClick?: () => void; children?: ReactNode };
  if (props.children === label) props.onClick?.();
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  clickText(rendered, label);
}

function clickClass(node: ReactNode, className: string) {
  if (Array.isArray(node)) {
    for (const child of node) clickClass(child, className);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as { className?: string; onClick?: () => void; children?: ReactNode };
  if (props.className === className) props.onClick?.();
  // A component's markup is its return value. Host nodes already carry their children.
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  clickClass(rendered, className);
}

test("a thread is one card with its summary; opened, its lines read like a channel", () => {
  const members = [
    {
      name: "Lead",
      role: "Coordinator",
      harness: "claude-code" as const,
      color: "#a89bcc",
      coordinator: true,
    },
    { name: "Theory", role: "Theory", harness: "codex" as const, color: "#7f9fcf", coordinator: false },
  ];
  const base = { to: "user", time: 1, thread: "review" } as const;
  const messages = [
    {
      ...base,
      id: "t",
      from: "Lead",
      kind: "thread" as const,
      threadStatus: "open" as const,
      text: "review",
      audience: ["Lead", "Theory"],
    },
    { ...base, id: "a", from: "Lead", to: "Theory", kind: "say" as const, text: "check the bound" },
    { ...base, id: "u", from: "user", to: "Theory", kind: "say" as const, text: "and the step?" },
    {
      ...base,
      id: "z",
      from: "Lead",
      kind: "thread" as const,
      threadStatus: "closed" as const,
      text: "the bound holds",
    },
  ];
  const props = {
    members,
    channel: { messages, queue: {} },
    trace: [],
    notices: [],
    runs: [],
    onInspect: () => {},
  };
  {
    const { html } = renderChat(props);
    assert.match(html, /review<\/span>[\s\S]*2 replies/);
    assert.match(html, /class="thread-card"/);
    assert.match(html, /the bound holds/);
    // The channel shows the card only. The thread's lines are read inside the thread.
    // The chat card quotes the starter's first line, like a Slack thread; the later lines stay inside.
    assert.doesNotMatch(html, /and the step\?/);
    assert.match(html, /thread-opening">check the bound/);
    assert.doesNotMatch(html, /Reply in thread|<details/);
  }
  const thread = foldThreads(messages)[0];
  const { html } = renderChat({ ...props, thread });
  assert.match(html, /check the bound/);
  assert.match(html, /and the step\?/);
  assert.match(html, /Thread closed: the bound holds/);
  assert.doesNotMatch(html, /class="thread-card"/);
});

test("agents talking to agents are one folded row; the user's lines and answers stay bubbles", () => {
  const members = [
    {
      name: "Lead",
      role: "Coordinator",
      harness: "claude-code" as const,
      color: "#e6e6e6",
      coordinator: true,
    },
    { name: "Theory", role: "Theory", harness: "codex" as const, color: "#8eb4d4", coordinator: false },
  ];
  const at = { time: 1 } as const;
  const { html } = renderChat({
    members,
    channel: {
      messages: [
        { ...at, id: "1", from: "user", to: "Lead", kind: "say" as const, text: "derive it" },
        { ...at, id: "2", from: "Lead", to: "Theory", kind: "say" as const, text: "please derive" },
        { ...at, id: "3", from: "Theory", to: "Lead", kind: "report" as const, text: "derived" },
        { ...at, id: "4", from: "Lead", to: "user", kind: "status" as const, text: "half there" },
        { ...at, id: "5", from: "Lead", to: "user", kind: "say" as const, text: "the bound holds" },
      ],
      queue: {},
    },
    trace: [],
    notices: [],
    runs: [],
    onInspect: () => {},
  });
  assert.match(html, /Agent conversation · 3 messages/);
  // One card for the final answer; the delegation, report, and status sit in the fold.
  assert.equal(html.match(/class="channel-msg"/g)?.length, 1);
  assert.match(html, /class="channel-user"/);
});

test("every queued and working line lives in one activity row with unique keys", () => {
  const items = buildTranscript({
    messages: [],
    members: [],
    turns: [],
    queue: { Theory: 1, Reviewer: 2 },
    working: [
      { name: "Theory", color: "#fff", line: "Waiting on @Numerics" },
      { name: "Numerics", color: "#fff", line: "Thinking…" },
    ],
    notices: [],
    waiting: [],
  });
  assert.equal(items.length, 1);
  const row = items[0];
  assert.equal(row?.kind, "activity");
  if (row?.kind !== "activity") return;
  assert.equal(row.parts.length, 4);
  assert.equal(new Set(row.parts.map((part) => part.key)).size, 4);
});

test("a turn the user asked for stays a plain working line, outside the agent fold", () => {
  const at = { time: 1, audience: undefined };
  const items = buildTranscript({
    messages: [
      { ...at, id: "1", from: "user", to: "Theory", kind: "say" as const, text: "@Theory derive it" },
      { ...at, id: "2", from: "Lead", to: "Numerics", kind: "say" as const, text: "run it" },
    ],
    members: [],
    turns: [],
    queue: {},
    working: [
      { name: "Theory", color: "#fff", line: "Thinking…" },
      { name: "Numerics", color: "#fff", line: "Thinking…" },
    ],
    notices: [],
    waiting: [],
  });
  const kinds = items.map((item) => item.kind);
  assert.ok(kinds.includes("working"));
  const fold = items.find((item) => item.kind === "activity");
  assert.deepEqual(fold?.kind === "activity" ? fold.parts.map((part) => part.key) : [], ["working-Numerics"]);
});
