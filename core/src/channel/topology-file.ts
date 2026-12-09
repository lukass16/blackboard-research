import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "smol-toml";
import type { Project, ProjectConfig } from "../project.js";
import type { ChannelTopology } from "../protocol.js";
import { topologyFromConfig, writeChannelTopology } from "./topology.js";

/**
 * Write `[channel]` and remember it on the open project.
 * Kept off `topology.ts` so the graph can import the layout rules in the browser.
 * Parse before the write, so a bad edit never lands.
 */
export async function saveChannelTopology(project: Project, next: ChannelTopology): Promise<ChannelTopology> {
  const file = path.join(project.root, "lilac.toml");
  const current = await readFile(file, "utf8").catch(() => "");
  const written = writeChannelTopology(current, next);
  const parsed = parse(written) as ProjectConfig;
  const round = topologyFromConfig(parsed);
  await writeFile(file, written);
  project.config.channel = parsed.channel;
  return round;
}
