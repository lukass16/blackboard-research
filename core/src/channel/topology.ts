import type { ProjectConfig } from "../project.js";
import type { ChannelTopology, TopologyLink, TopologyMode } from "../protocol.js";

/**
 * The channel layout: which agent may @ which other agent.
 * The router asks `reaches`. The graph draws `visibleLinks`. Both read this one model,
 * so a mode cannot mean one thing on the wire and another on the screen.
 */

const MODES = new Set<TopologyMode>(["central", "full", "custom"]);

/** No `[channel]` table. Lead is the hub. */
export const CENTRAL_TOPOLOGY: ChannelTopology = { mode: "central", links: [] };

type RosterName = { name: string; coordinator: boolean };

/** Read `[channel]` from a parsed lilac.toml. A missing table is the star. A bad mode is an error. */
export function topologyFromConfig(config: ProjectConfig): ChannelTopology {
  const raw = config.channel;
  if (!raw?.topology && !(raw?.links && raw.links.length > 0)) return { mode: "central", links: [] };
  return normalizeTopology({
    mode: (raw.topology ?? "central") as TopologyMode,
    links: (raw.links ?? []).map((link) => ({
      from: link.from ?? "",
      to: link.to ?? "",
      ...(link.directed ? { directed: true } : {}),
    })),
  });
}

/** Drop blank and self links. One undirected edge covers both directions. */
export function normalizeTopology(input: ChannelTopology): ChannelTopology {
  if (!MODES.has(input.mode)) throw new Error("[channel] topology must be central, full, or custom");
  const links: TopologyLink[] = [];
  const seen = new Set<string>();
  for (const link of input.links ?? []) {
    const from = link.from.trim();
    const to = link.to.trim();
    if (!from || !to || same(from, to)) continue;
    const directed = link.directed === true;
    const key = directed ? `${from.toLowerCase()}>${to.toLowerCase()}` : pairKey(from, to);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(directed ? { from, to, directed: true } : { from, to });
  }
  return { mode: input.mode, links };
}

/** True when `from` may @ `to`. The user is not a member and is not asked here. */
export function reaches(
  topology: ChannelTopology,
  roster: readonly RosterName[],
  from: string,
  to: string,
): boolean {
  if (same(from, to)) return false;
  const speaker = find(roster, from);
  const target = find(roster, to);
  if (!speaker || !target) return false;
  if (topology.mode === "full") return true;
  if (topology.mode === "central") return speaker.coordinator || target.coordinator;
  return topology.links.some((link) => linkAllows(link, speaker.name, target.name));
}

/** Roster names this member may @, in roster order. The prompt lists these. */
export function recipients(topology: ChannelTopology, roster: readonly RosterName[], from: string): string[] {
  return roster.filter((member) => reaches(topology, roster, from, member.name)).map((member) => member.name);
}

/** The sentence the first prompt uses. Empty means the layout allows nobody. */
export function addressLine(names: readonly string[]): string {
  if (names.length === 0) return "You may address: nobody.";
  return `You may address: ${names.map((name) => `@${name}`).join(", ")}.`;
}

/**
 * Edges the graph should draw. Central is the star, full is every pair, custom is the saved links.
 * Subagent spokes are not speech edges. The layout adds those itself.
 */
export function visibleLinks(topology: ChannelTopology, roster: readonly RosterName[]): TopologyLink[] {
  if (topology.mode === "custom") return topology.links;
  if (topology.mode === "full") return meshLinks(roster);
  return starLinks(roster);
}

/** Lead to each worker, both ways. The lines a custom session starts from when none are saved. */
export function starLinks(roster: readonly RosterName[]): TopologyLink[] {
  const lead = roster.find((member) => member.coordinator) ?? roster[0];
  if (!lead) return [];
  return roster
    .filter((member) => !same(member.name, lead.name))
    .map((member) => ({ from: lead.name, to: member.name }));
}

/**
 * Switch mode. Entering custom with no saved links seeds the star, so the graph does not go blank.
 * Links already drawn stay put.
 */
export function applyMode(
  topology: ChannelTopology,
  mode: TopologyMode,
  roster: readonly RosterName[],
): ChannelTopology {
  if (mode === "custom" && topology.links.length === 0) return { mode, links: starLinks(roster) };
  return { mode, links: topology.links };
}

/**
 * Drag between two agents. A second drag on the same pair removes it.
 * `directed` keeps only `from` → `to` (Alt-drag). An undirected edge becomes that arrow.
 */
export function toggleLink(
  links: readonly TopologyLink[],
  from: string,
  to: string,
  directed = false,
): TopologyLink[] {
  if (same(from, to)) return [...links];
  const index = links.findIndex((link) => samePair(link, from, to));
  if (index < 0) return [...links, directed ? { from, to, directed: true } : { from, to }];
  const existing = links[index];
  if (!existing) return [...links];
  if (directed && !existing.directed)
    return links.map((link, i) => (i === index ? { from, to, directed: true } : link));
  if (directed && existing.directed && same(existing.from, from) && same(existing.to, to))
    return links.filter((_, i) => i !== index);
  if (directed) return links.map((link, i) => (i === index ? { from, to, directed: true } : link));
  return links.filter((_, i) => i !== index);
}

/** Click a line. The pair is gone, whichever way it pointed. */
export function cutLink(links: readonly TopologyLink[], from: string, to: string): TopologyLink[] {
  return links.filter((link) => !samePair(link, from, to));
}

/** Stable string for the next-turn refresh. A change means the allow list in the intro is stale. */
export function topologyKey(topology: ChannelTopology): string {
  const links = topology.links
    .map((link) => `${link.from.toLowerCase()}\t${link.to.toLowerCase()}\t${link.directed ? "1" : "0"}`)
    .sort();
  return `${topology.mode}\n${links.join("\n")}`;
}

/**
 * Rewrite `[channel]` in lilac.toml. Comments and other tables stay.
 * `[[channel.links]]` is replaced as a block, so a stale edge cannot survive a save.
 */
export function writeChannelTopology(toml: string, topology: ChannelTopology): string {
  const saved = normalizeTopology(topology);
  const withoutLinks = stripChannelLinks(writeTopologyMode(toml, saved.mode));
  const trimmed = withoutLinks.replace(/\s*$/, "");
  if (saved.links.length === 0) return `${trimmed}\n`;
  const blocks = saved.links
    .map((link) => {
      const directed = link.directed ? "\ndirected = true" : "";
      return `[[channel.links]]\nfrom = ${JSON.stringify(link.from)}\nto = ${JSON.stringify(link.to)}${directed}`;
    })
    .join("\n\n");
  return `${trimmed}\n\n${blocks}\n`;
}

function meshLinks(roster: readonly RosterName[]): TopologyLink[] {
  const links: TopologyLink[] = [];
  for (let i = 0; i < roster.length; i++) {
    for (let j = i + 1; j < roster.length; j++) {
      const a = roster[i];
      const b = roster[j];
      if (!a || !b) continue;
      links.push({ from: a.name, to: b.name });
    }
  }
  return links;
}

function linkAllows(link: TopologyLink, from: string, to: string): boolean {
  if (link.directed) return same(link.from, from) && same(link.to, to);
  return samePair(link, from, to);
}

function samePair(link: TopologyLink, from: string, to: string): boolean {
  return (same(link.from, from) && same(link.to, to)) || (same(link.from, to) && same(link.to, from));
}

function pairKey(a: string, b: string): string {
  return [a.toLowerCase(), b.toLowerCase()].sort().join("--");
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function find(roster: readonly RosterName[], name: string) {
  return roster.find((member) => same(member.name, name));
}

/** Put `topology = "..."` under `[channel]`, leaving the rest of that table and every other table. */
function writeTopologyMode(toml: string, mode: TopologyMode): string {
  const line = `topology = "${mode}"`;
  const header = /^\[channel\][ \t]*$/m.exec(toml);
  if (!header) {
    const gap = toml === "" || toml.endsWith("\n\n") ? "" : toml.endsWith("\n") ? "\n" : "\n\n";
    return `${toml}${gap}[channel]\n${line}\n`;
  }
  const start = header.index + header[0].length;
  const rest = toml.slice(start);
  const nextHeader = rest.search(/^\[/m);
  const body = nextHeader < 0 ? rest : rest.slice(0, nextHeader);
  const keyLine = /^topology[ \t]*=[ \t]*\S+/m;
  const replaced = keyLine.test(body)
    ? body.replace(keyLine, line)
    : `\n${line}${body.startsWith("\n") ? body : `\n${body}`}`;
  return toml.slice(0, start) + replaced + (nextHeader < 0 ? "" : rest.slice(nextHeader));
}

/** Drop every `[[channel.links]]` table. The next header ends one. */
function stripChannelLinks(toml: string): string {
  const kept: string[] = [];
  let skipping = false;
  for (const line of toml.split("\n")) {
    if (/^\[\[channel\.links\]\][ \t]*$/.test(line)) {
      skipping = true;
      continue;
    }
    if (skipping && /^\[/.test(line)) skipping = false;
    if (skipping) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n");
}
