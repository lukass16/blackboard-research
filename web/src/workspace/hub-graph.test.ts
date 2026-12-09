import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentNode, ChannelMessage, RosterMember } from "@lilac/core/protocol";
import {
  channelHub,
  type HubLayout,
  LINK_LINGER_MS,
  LINK_WORK_MS,
  layoutHub,
  linkPath,
  messageFlow,
  RECENT_LINKS,
  recentLinks,
} from "./hub-graph.js";

const roster: RosterMember[] = [
  { name: "lead", role: "Lead", harness: "claude-code", color: "#abc", coordinator: true },
  { name: "theory", role: "Theory", harness: "codex", color: "#def", coordinator: false },
  { name: "numerics", role: "Numerics", harness: "claude-code", color: "#123", coordinator: false },
];

function node(patch: Partial<AgentNode> & Pick<AgentNode, "id" | "parent" | "agent" | "kind">): AgentNode {
  return {
    type: "Explore",
    description: "",
    prompt: "",
    status: "done",
    activity: "",
    startedAt: 0,
    tools: [],
    ...patch,
  };
}

function message(from: string, to: string): ChannelMessage {
  return { id: `${from}>${to}`, from, to, kind: "say", text: "ping", time: 0 };
}

test("the coordinator is the hub and workers share one ring", () => {
  const { members, subagents } = channelHub(roster, []);
  const layout = layoutHub(members, subagents);
  const lead = layout.nodes.find((item) => item.key === "lead");
  const theory = layout.nodes.find((item) => item.key === "theory");
  const numerics = layout.nodes.find((item) => item.key === "numerics");
  assert.equal(members.find((member) => member.name === "lead")?.harness, "Claude Code");
  assert.equal(members.find((member) => member.name === "theory")?.harness, "Codex");
  assert.equal(lead?.kind, "coordinator");
  assert.equal(lead?.x, layout.cx);
  assert.equal(lead?.y, layout.cy);
  assert.ok(lead && theory && lead.r >= theory.r + 6);
  assert.ok(lead && theory && numerics);
  const distance = (item: { x: number; y: number }) => Math.hypot(item.x - lead.x, item.y - lead.y);
  assert.ok(Math.abs(distance(theory) - distance(numerics)) <= 1);
  assert.deepEqual(
    layout.edges.filter((edge) => !edge.sub).map((edge) => edge.key),
    ["lead>theory", "lead>numerics"],
  );
});

test("a member caption is the name over the harness, and the role stays off the node", () => {
  const { members, subagents } = channelHub(roster, []);
  const layout = layoutHub(members, subagents);
  const theory = layout.nodes.find((item) => item.key === "theory");
  const lead = layout.nodes.find((item) => item.key === "lead");
  assert.deepEqual(
    theory?.lines.map((line) => [line.id, line.text]),
    [
      ["name", "theory"],
      ["harness", "Codex"],
    ],
  );
  assert.equal(theory?.role, "Theory");
  assert.equal(theory?.ly < (theory?.y ?? 0), true);
  assert.deepEqual(
    lead?.lines.map((line) => line.id),
    ["name", "harness"],
  );
  assert.equal(lead?.role, "Lead");
  assert.equal(captionsClear(layout), true);
});

test("captions stay clear of spokes at any ring size", () => {
  for (const count of [1, 2, 3, 4, 5, 6, 8]) {
    const listed: RosterMember[] = [
      roster[0],
      ...Array.from({ length: count }, (_, index) => ({
        name: `w${index}`,
        role: `Role ${index}`,
        harness: "codex" as const,
        color: "#111",
        coordinator: false,
      })),
    ];
    const { members, subagents } = channelHub(listed, []);
    assert.equal(captionsClear(layoutHub(members, subagents)), true, `${count} workers`);
  }
});

test("a subagent hangs outside the roster member named by AgentNode.agent", () => {
  const { members, subagents } = channelHub(roster, [
    node({ id: "turn", parent: null, agent: "theory", kind: "turn", status: "running" }),
    node({ id: "sub", parent: "turn", agent: "theory", kind: "subagent", type: "Explore", startedAt: 2 }),
    node({ id: "other", parent: "turn", agent: "stranger", kind: "subagent" }),
  ]);
  assert.equal(members.find((member) => member.name === "theory")?.active, true);
  assert.equal(members.find((member) => member.name === "lead")?.color, "#abc");
  assert.deepEqual(subagents, [{ id: "sub", parent: "theory", label: "Explore", active: false }]);
  const layout = layoutHub(members, subagents);
  const theory = layout.nodes.find((item) => item.key === "theory");
  const child = layout.nodes.find((item) => item.key === "sub");
  assert.equal(child?.kind, "subagent");
  assert.ok(theory && child);
  const fromCenter = (item: { x: number; y: number }) => Math.hypot(item.x - layout.cx, item.y - layout.cy);
  assert.ok(fromCenter(child) > fromCenter(theory));
});

test("a coordinator subagent sits off the spokes when a worker is straight below", () => {
  for (const count of [2, 4]) {
    const listed: RosterMember[] = [
      roster[0],
      ...Array.from({ length: count }, (_, index) => ({
        name: `w${index}`,
        role: "",
        harness: "codex" as const,
        color: "#111",
        coordinator: false,
      })),
    ];
    const { members, subagents } = channelHub(listed, [
      node({ id: "sub", parent: null, agent: "lead", kind: "subagent", type: "Explore" }),
    ]);
    const layout = layoutHub(members, subagents);
    const child = layout.nodes.find((item) => item.key === "sub");
    const workers = layout.nodes.filter((item) => item.kind === "worker");
    assert.ok(child);
    const angle = (item: { x: number; y: number }) => Math.atan2(item.y - layout.cy, item.x - layout.cx);
    const childAngle = angle(child);
    for (const worker of workers) {
      const delta = Math.atan2(Math.sin(childAngle - angle(worker)), Math.cos(childAngle - angle(worker)));
      assert.ok(Math.abs(delta) > 0.2, `${count} workers share a spoke with the subagent`);
    }
  }
});

test("an empty roster draws nobody", () => {
  const { members, subagents } = channelHub(
    [],
    [node({ id: "sub", parent: null, agent: "lead", kind: "subagent" })],
  );
  assert.deepEqual(members, []);
  assert.deepEqual(subagents, []);
});

test("a member-to-member message becomes a dot, and a user line does not", () => {
  const { members } = channelHub(roster, []);
  assert.deepEqual(messageFlow(message("lead", "theory"), members), {
    id: "lead>theory",
    from: "lead",
    to: "theory",
    color: "#abc",
  });
  assert.deepEqual(messageFlow(message("theory", "numerics"), members), {
    id: "theory>numerics",
    from: "theory",
    to: "numerics",
    color: "#def",
  });
  assert.equal(messageFlow(message("user", "lead"), members), undefined);
});

type LabelBox = { left: number; right: number; top: number; bottom: number };

/** Approximate the drawn caption. A miss here means a spoke or disc runs through the text. */
function captionsClear(layout: HubLayout) {
  const boxes = layout.nodes.filter((node) => node.lines.length > 0).map(labelBox);
  for (const box of boxes) {
    for (const edge of layout.edges) {
      if (segmentHitsRect(edge.x1, edge.y1, edge.x2, edge.y2, box)) return false;
    }
    for (const node of layout.nodes) {
      if (circleHitsRect(node.x, node.y, node.r + 1, box)) return false;
    }
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
        return false;
    }
  }
  return true;
}

function labelBox(node: HubLayout["nodes"][number]): LabelBox {
  const width = Math.max(...node.lines.map((line) => line.text.length * (line.id === "name" ? 6.6 : 5.6)), 8);
  const top = node.ly - 9;
  const bottom = node.ly + Math.max(0, node.lines.length - 1) * 12 + 3;
  const left =
    node.anchor === "start" ? node.lx : node.anchor === "end" ? node.lx - width : node.lx - width / 2;
  return { left, right: left + width, top, bottom };
}

function circleHitsRect(cx: number, cy: number, r: number, box: LabelBox) {
  const x = Math.max(box.left, Math.min(cx, box.right));
  const y = Math.max(box.top, Math.min(cy, box.bottom));
  return (x - cx) ** 2 + (y - cy) ** 2 < r * r;
}

function segmentHitsRect(x1: number, y1: number, x2: number, y2: number, box: LabelBox) {
  const inside = (x: number, y: number) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  if (inside(x1, y1) || inside(x2, y2)) return true;
  return (
    segmentsCross(x1, y1, x2, y2, box.left, box.top, box.right, box.top) ||
    segmentsCross(x1, y1, x2, y2, box.right, box.top, box.right, box.bottom) ||
    segmentsCross(x1, y1, x2, y2, box.right, box.bottom, box.left, box.bottom) ||
    segmentsCross(x1, y1, x2, y2, box.left, box.bottom, box.left, box.top)
  );
}

function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
) {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const ab = cross(ax, ay, bx, by, cx, cy) * cross(ax, ay, bx, by, dx, dy);
  const cd = cross(cx, cy, dx, dy, ax, ay) * cross(cx, cy, dx, dy, bx, by);
  return ab < 0 && cd < 0;
}

test("recent links keep the latest message per directed pair, newest first, members only", () => {
  const say = (id: string, from: string, to: string): ChannelMessage => ({
    id,
    from,
    to,
    kind: "say",
    text: id,
    time: Number(id),
  });
  const members = [
    { name: "lead", color: "#a", active: false },
    { name: "theory", color: "#b", active: false },
    { name: "numerics", color: "#c", active: false },
  ];
  const links = recentLinks(
    [
      say("1", "lead", "theory"),
      say("2", "user", "lead"),
      say("3", "theory", "lead"),
      say("4", "lead", "theory"),
      say("5", "theory", "numerics"),
    ],
    members,
    6,
  );
  // Worker to worker counts. The older lead to theory is replaced by the newer one, and `user` is skipped.
  assert.deepEqual(
    links.map((link) => [link.key, link.rank, link.color]),
    [
      ["theory>numerics", 0, "#b"],
      ["lead>theory", 1, "#a"],
      ["theory>lead", 2, "#b"],
    ],
  );
  const many = Array.from({ length: 12 }, (_, index) => say(String(index), `w${index}`, "lead"));
  assert.equal(
    recentLinks(
      many,
      [
        { name: "lead", color: "#a", active: false },
        ...many.map((m) => ({ name: m.from, color: "#b", active: false })),
      ],
      12,
    ).length,
    RECENT_LINKS,
  );
});

test("a conversation is drawn only while it is fresh or its receiver is still working", () => {
  const messages: ChannelMessage[] = [
    { id: "m", from: "lead", to: "theory", kind: "say", text: "go", time: 1_000 },
  ];
  const idle = [
    { name: "lead", color: "#a", active: false },
    { name: "theory", color: "#b", active: false },
  ];
  const working = [idle[0], { ...idle[1], active: true }];
  assert.equal(recentLinks(messages, idle, 1_000 + LINK_LINGER_MS - 1).length, 1);
  // Past the linger, an idle receiver means the conversation is over.
  assert.equal(recentLinks(messages, idle, 1_000 + LINK_LINGER_MS).length, 0);
  // A receiver still on the task keeps it live, until the long cutoff.
  assert.equal(recentLinks(messages, working, 1_000 + LINK_LINGER_MS + 30_000).length, 1);
  assert.equal(recentLinks(messages, working, 1_000 + LINK_WORK_MS).length, 0);
});

test("a flow line stops short of both discs and takes opposite lanes in opposite directions", () => {
  const node = (x: number, y: number, r: number) => ({ x, y, r }) as HubLayout["nodes"][number];
  const a = node(0, 0, 18);
  const b = node(200, 0, 9);
  const forward = linkPath(a, b, 3);
  const back = linkPath(b, a, 3);
  const end = (path: string) => path.split(" ").slice(-2).map(Number);
  // Ends before the target's edge (x = 200 - 9), not at its center.
  assert.ok(end(forward)[0] < 191);
  assert.ok(end(back)[0] > 18);
  // The control point's side flips with the direction of travel.
  const control = (path: string) => Number(path.split("Q")[1]?.split(" ")[1]);
  assert.ok(control(forward) > 0 && control(back) < 0);
});
