import type { AgentNode, ChannelMessage, RosterMember } from "@lilac/core/protocol";
import { HARNESS_LABEL } from "./channel";

/**
 * The Agents window draws the channel as a hub. Roster members sit on the spokes.
 * A subagent is not a member: it hangs under the roster name in `AgentNode.agent`.
 * Color and role come from the roster (the same fields the chat uses), never from the node.
 * A node draws its name and harness only. The role rides the tooltip. Live status stays in the sidebar.
 * The harness caption is `HARNESS_LABEL`, the same map the chat uses.
 */

/** How long a message dot takes to travel a spoke. The window drops the dot after this. */
export const FLOW_MS = 1150;

export type HubMember = {
  name: string;
  role: string;
  harness: string;
  color: string;
  coordinator: boolean;
  active: boolean;
};

export type HubSubagent = {
  id: string;
  // Roster name this helper belongs to (`AgentNode.agent`), not the tool-call id.
  parent: string;
  label: string;
  active: boolean;
};

export type HubFlow = { id: string; from: string; to: string; color: string };

/** The latest message on one directed pair of members. Rank 0 is the newest, so the view fades the rest. */
export type HubLink = { key: string; from: string; to: string; color: string; rank: number };

export type HubLine = { id: "name" | "harness" | "label"; text: string };

/** One drawn point. `lines` are the caption (name, then harness), drawn at `lx`,`ly`. */
export type HubNode = {
  key: string;
  kind: "coordinator" | "worker" | "subagent";
  x: number;
  y: number;
  r: number;
  color: string;
  active: boolean;
  /** Roster role. The tooltip shows it. The caption does not. */
  role: string;
  lines: HubLine[];
  lx: number;
  ly: number;
  anchor: "start" | "middle" | "end";
};

/** A spoke, a speech chord, or the short link out to a subagent. `directed` draws an arrow. */
export type HubEdge = {
  key: string;
  from: string;
  to: string;
  sub: boolean;
  directed?: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type HubLayout = {
  width: number;
  height: number;
  cx: number;
  cy: number;
  nodes: HubNode[];
  edges: HubEdge[];
};

const VIEW = { width: 560, height: 480, cx: 280, cy: 220, ring: 136 };
const RADIUS = { coordinator: 18, worker: 9, subagent: 4 };
// Sideways step between sibling subagents. Their captions are about this wide.
const SUBAGENT_GAP = 56;

/** Members of the shared roster, plus who is working. Color and role stay on the roster. */
export function channelHub(roster: RosterMember[], nodes: AgentNode[]) {
  const listed = roster.map((member) => ({
    name: member.name,
    role: member.role,
    harness: HARNESS_LABEL[member.harness],
    color: member.color,
    coordinator: member.coordinator,
  }));
  // The protocol promises one coordinator. If a list arrives without one, the first member is the hub.
  if (listed.length > 0 && !listed.some((member) => member.coordinator)) listed[0].coordinator = true;
  const present = new Set(listed.map((member) => member.name));
  const active = new Set(nodes.filter((node) => node.status === "running").map((node) => node.agent));
  const members: HubMember[] = listed.map((member) => ({ ...member, active: active.has(member.name) }));
  const subagents: HubSubagent[] = nodes
    .filter((node) => node.kind === "subagent" && present.has(node.agent))
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((node) => ({
      id: node.id,
      parent: node.agent,
      label: node.type,
      active: node.status === "running",
    }));
  return { members, subagents };
}

/**
 * A dot rides any member-to-member line, including a worker-to-worker chord in a mesh.
 * `user` and `channel` are not members, so those lines do not travel.
 */
export function messageFlow(
  message: ChannelMessage,
  members: Array<Pick<HubMember, "name" | "color">>,
): HubFlow | undefined {
  const from = members.find((member) => member.name === message.from);
  const to = members.find((member) => member.name === message.to);
  if (!from || !to || from.name === to.name) return;
  return { id: message.id, from: from.name, to: to.name, color: from.color };
}

/**
 * Speech chords between member discs. The caller passes the links the layout allows.
 * Subagent spokes stay on `layoutHub`. These replace the old star so a mesh is not drawn twice.
 */
export function speechEdges(
  nodes: ReadonlyArray<Pick<HubNode, "key" | "kind" | "x" | "y" | "r">>,
  links: ReadonlyArray<{ from: string; to: string; directed?: boolean }>,
): HubEdge[] {
  const members = new Map(
    nodes.filter((node) => node.kind !== "subagent").map((node) => [node.key.toLowerCase(), node]),
  );
  const edges: HubEdge[] = [];
  for (const link of links) {
    const from = members.get(link.from.toLowerCase());
    const to = members.get(link.to.toLowerCase());
    if (!from || !to) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const gap = 4;
    edges.push({
      key: `${from.key}>${to.key}`,
      from: from.key,
      to: to.key,
      sub: false,
      directed: link.directed === true,
      x1: Math.round(from.x + (dx / len) * (from.r + gap)),
      y1: Math.round(from.y + (dy / len) * (from.r + gap)),
      x2: Math.round(to.x - (dx / len) * (to.r + gap)),
      y2: Math.round(to.y - (dy / len) * (to.r + gap)),
    });
  }
  return edges;
}

/** How many live conversations the graph draws at once. */
export const RECENT_LINKS = 5;
/** A message stays drawn this long after it is sent... */
export const LINK_LINGER_MS = 8_000;
/** ...and, while its receiver is still working, up to this long. */
export const LINK_WORK_MS = 120_000;

/**
 * Who is talking to whom right now: the latest message on each directed pair of members, newest first,
 * kept only while it is fresh or its receiver is still working on it. A quiet channel draws nothing.
 * Unlike `messageFlow`, this includes worker-to-worker. `user` and `channel` are not members.
 */
export function recentLinks(
  messages: ChannelMessage[],
  members: Array<Pick<HubMember, "name" | "color" | "active">>,
  now: number,
): HubLink[] {
  const links: HubLink[] = [];
  for (let index = messages.length - 1; index >= 0 && links.length < RECENT_LINKS; index--) {
    const message = messages[index];
    const from = members.find((member) => member.name === message?.from);
    const to = members.find((member) => member.name === message?.to);
    if (!message || !from || !to || from.name === to.name) continue;
    const age = now - message.time;
    if (age >= LINK_LINGER_MS && !(to.active && age < LINK_WORK_MS)) continue;
    const key = `${from.name}>${to.name}`;
    if (links.some((link) => link.key === key)) continue;
    links.push({ key, from: from.name, to: to.name, color: from.color, rank: links.length });
  }
  return links;
}

/**
 * A line from one node to another, stopping short of both discs. It runs `lane` px to the right of the
 * direction of travel, so A to B and B to A sit side by side instead of on top of each other. `bend`
 * arcs it further out (worker to worker, so it clears the hub).
 */
export function linkPath(from: HubNode, to: HubNode, lane: number, bend = 0): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  // Right of travel, in screen coordinates (y down).
  const px = -dy / len;
  const py = dx / len;
  const cx = (from.x + to.x) / 2 + px * (lane + bend);
  const cy = (from.y + to.y) / 2 + py * (lane + bend);
  // Each end leaves its disc along its own tangent, which points at the control point.
  const trim = (node: HubNode, pad: number) => {
    const tx = cx - node.x;
    const ty = cy - node.y;
    const size = Math.hypot(tx, ty) || 1;
    return [
      node.x + px * lane + (tx / size) * (node.r + pad),
      node.y + py * lane + (ty / size) * (node.r + pad),
    ];
  };
  const [x1, y1] = trim(from, 4);
  const [x2, y2] = trim(to, 4);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/** Coordinator at the center, workers on one ring, each subagent just outside its parent. */
export function layoutHub(members: HubMember[], subagents: HubSubagent[]): HubLayout {
  const { width, height, cx, cy, ring } = VIEW;
  const center = members.find((member) => member.coordinator) ?? members[0];
  const nodes: HubNode[] = [];
  const edges: HubEdge[] = [];
  if (!center) return { width, height, cx, cy, nodes, edges };

  const workers = members.filter((member) => member !== center);
  const placedWorkers: HubNode[] = [];
  workers.forEach((member, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / workers.length;
    const x = Math.round(cx + ring * Math.cos(angle));
    const y = Math.round(cy + ring * Math.sin(angle));
    // Captions sit further out along the spoke, past the disc, so the line stops before the text.
    const node = placeMember(member, x, y, "worker", unit(x - cx, y - cy));
    placedWorkers.push(node);
    nodes.push(node);
  });
  // The hub caption takes the widest gap between spokes. A label under the disc would cross one.
  // Spokes are evenly spaced, so the gap is 2π/N. The caption sits just far enough out to clear both.
  const hubReach =
    workers.length > 1
      ? Math.max(0, HUB_CLEARANCE / Math.sin(Math.PI / workers.length) - (RADIUS.coordinator + CAPTION_GAP))
      : 0;
  const coordinator = placeMember(center, cx, cy, "coordinator", gapAim(cx, cy, placedWorkers), hubReach);
  nodes.unshift(coordinator);
  for (const node of placedWorkers) edges.push(link(coordinator, node, false));

  for (const parent of nodes.filter((node) => node.kind !== "subagent")) {
    const children = subagents.filter((child) => child.parent === parent.key);
    // Workers start at the top and step evenly. A subagent straight down would sit on that spoke
    // when the ring has 2 or 4 workers, so the coordinator's helpers take the gap after the top spoke.
    const aim = -Math.PI / 2 + (workers.length > 0 ? Math.PI / workers.length : Math.PI);
    children.forEach((child, index) => {
      // The coordinator's helpers spread sideways, wide enough that two captions do not touch.
      const side = (index - (children.length - 1) / 2) * SUBAGENT_GAP;
      const along = parent.r + 64;
      const at =
        parent.kind === "coordinator"
          ? {
              x: Math.round(parent.x + Math.cos(aim) * along - Math.sin(aim) * side),
              y: Math.round(parent.y + Math.sin(aim) * along + Math.cos(aim) * side),
              angle: aim,
            }
          : fan(parent, cx, cy, index);
      // The caption goes on the dot's far side from its parent, so it never lands on the parent's own caption.
      const ux = Math.cos(at.angle);
      const uy = Math.sin(at.angle);
      const onSide = Math.abs(ux) > 0.5;
      const node: HubNode = {
        key: child.id,
        kind: "subagent",
        x: at.x,
        y: at.y,
        r: RADIUS.subagent,
        color: "var(--muted)",
        active: child.active,
        role: "",
        lines: child.label ? [{ id: "label", text: child.label }] : [],
        lx: onSide ? at.x + Math.sign(ux) * (RADIUS.subagent + 6) : at.x,
        ly: onSide ? at.y + 4 : at.y + (uy > 0 ? RADIUS.subagent + 12 : -RADIUS.subagent - 6),
        anchor: onSide ? (ux > 0 ? "start" : "end") : "middle",
      };
      nodes.push(node);
      edges.push(link(parent, node, true));
    });
  }
  return { width, height, cx, cy, nodes, edges };
}

const CAPTION_LINE = 12;
// Space between a disc and its caption.
const CAPTION_GAP = 14;
// How far the hub caption keeps from the nearest spoke. Narrower gaps push it further out.
const HUB_CLEARANCE = 40;

function placeMember(
  member: HubMember,
  x: number,
  y: number,
  kind: "coordinator" | "worker",
  aim: { ux: number; uy: number },
  reach = 0,
): HubNode {
  const r = RADIUS[kind];
  // Name over the harness. The role is not a line. It belongs on the tooltip.
  const lines: HubLine[] = [{ id: "name", text: member.name }];
  if (member.harness) lines.push({ id: "harness", text: member.harness });
  const caption = memberCaption(x, y, r, aim, lines.length, reach);
  return {
    key: member.name,
    kind,
    x,
    y,
    r,
    color: member.color,
    active: member.active,
    role: member.role,
    lines,
    ...caption,
  };
}

/** Bisector of the widest gap between workers, so the hub label misses every spoke. */
function gapAim(cx: number, cy: number, workers: Array<{ x: number; y: number }>) {
  if (workers.length === 0) return { ux: 0, uy: 1 };
  const angles = workers.map((worker) => Math.atan2(worker.y - cy, worker.x - cx)).sort((a, b) => a - b);
  let widest = -1;
  let mid = Math.PI / 2;
  for (let index = 0; index < angles.length; index++) {
    const start = angles[index] ?? 0;
    const next = index + 1 === angles.length ? (angles[0] ?? 0) + Math.PI * 2 : (angles[index + 1] ?? 0);
    const gap = next - start;
    if (gap > widest) {
      widest = gap;
      mid = start + gap / 2;
    }
  }
  return { ux: Math.cos(mid), uy: Math.sin(mid) };
}

function unit(dx: number, dy: number) {
  const len = Math.hypot(dx, dy) || 1;
  return { ux: dx / len, uy: dy / len };
}

/**
 * Two lines, name then harness, sitting just past the disc along `aim`.
 * Vertical aims stack the block beyond the disc. Side aims grow the text away from the hub.
 */
function memberCaption(
  x: number,
  y: number,
  r: number,
  aim: { ux: number; uy: number },
  lineCount: number,
  reach: number,
): Pick<HubNode, "lx" | "ly" | "anchor"> {
  const block = Math.max(0, lineCount - 1) * CAPTION_LINE;
  const ox = x + aim.ux * (r + CAPTION_GAP + reach);
  const oy = y + aim.uy * (r + CAPTION_GAP + reach);
  if (Math.abs(aim.ux) >= Math.abs(aim.uy)) {
    const ly = Math.round(oy - block / 2 + 4);
    return aim.ux >= 0
      ? { lx: Math.round(ox), ly, anchor: "start" }
      : { lx: Math.round(ox), ly, anchor: "end" };
  }
  if (aim.uy < 0) return { lx: Math.round(ox), ly: Math.round(oy - block), anchor: "middle" };
  return { lx: Math.round(ox), ly: Math.round(oy + 10), anchor: "middle" };
}

/**
 * A worker's subagents sit to either side of it, never straight out (that is where its caption runs)
 * and never straight back (that is its spoke). They alternate sides, a little further round each pair.
 */
function fan(parent: HubNode, cx: number, cy: number, index: number) {
  const outward = Math.atan2(parent.y - cy, parent.x - cx);
  const turn = ((75 + 35 * Math.floor(index / 2)) * Math.PI) / 180;
  const angle = outward + (index % 2 === 0 ? turn : -turn);
  const dist = parent.r + 52;
  return {
    x: Math.round(parent.x + Math.cos(angle) * dist),
    y: Math.round(parent.y + Math.sin(angle) * dist),
    angle,
  };
}

function link(parent: HubNode, child: HubNode, sub: boolean): HubEdge {
  const dx = child.x - parent.x;
  const dy = child.y - parent.y;
  const len = Math.hypot(dx, dy) || 1;
  const gap = 4;
  return {
    key: `${parent.key}>${child.key}`,
    from: parent.key,
    to: child.key,
    sub,
    x1: Math.round(parent.x + (dx / len) * (parent.r + gap)),
    y1: Math.round(parent.y + (dy / len) * (parent.r + gap)),
    x2: Math.round(child.x - (dx / len) * (child.r + gap)),
    y2: Math.round(child.y - (dy / len) * (child.r + gap)),
  };
}
