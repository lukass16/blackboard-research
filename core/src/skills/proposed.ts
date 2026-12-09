import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { splitFrontmatter } from "../frontmatter.js";
import { readProfile, writeProfile } from "../profiles/store.js";
import type { SkillProposal } from "../protocol.js";
import { installSkill, skillDocument } from "./library.js";
import { skillsDir, syncSkills, validateSkillText } from "./skills.js";

/**
 * Skills an agent suggests for itself live in `.lilac/skills/.proposed/<Agent>/<name>/SKILL.md`, beside the
 * library but outside it: nothing there is listed, linked or assigned until a person accepts.
 */

/** Proposals one agent may have waiting. */
const MAX_WAITING = 3;

const proposedDir = (root: string, agent: string) => path.join(skillsDir(root), ".proposed", agent);

async function readProposal(root: string, agent: string, name: string): Promise<SkillProposal> {
  const markdown = await readFile(path.join(proposedDir(root, agent), name, "SKILL.md"), "utf8").catch(() => {
    throw new Error(`${agent} has no proposed skill "${name}"`);
  });
  const { skill } = validateSkillText(markdown, name);
  return { agent, name, description: skill.description, text: splitFrontmatter(markdown).body.trim() };
}

/** What `agent` has waiting, oldest name first. */
export async function listProposals(root: string, agent: string): Promise<SkillProposal[]> {
  const entries = await readdir(proposedDir(root, agent), { withFileTypes: true }).catch(() => []);
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return Promise.all(names.sort().map((name) => readProposal(root, agent, name)));
}

/** Check a draft with the same rules as a library skill, then park it. Proposing a name again replaces it. */
export async function proposeSkill(
  root: string,
  agent: string,
  draft: { name: string; description: string; text: string },
): Promise<SkillProposal> {
  const name = draft.name.trim();
  const markdown = skillDocument(name, draft.description, draft.text);
  validateSkillText(markdown, name);
  const existing = await readdir(skillsDir(root)).catch(() => [] as string[]);
  if (existing.includes(name)) throw new Error(`"${name}" is already a project skill`);
  const waiting = await listProposals(root, agent);
  if (waiting.length >= MAX_WAITING && !waiting.some((item) => item.name === name))
    throw new Error(`${MAX_WAITING} of your skill proposals are waiting for a person`);
  await mkdir(path.join(proposedDir(root, agent), name), { recursive: true });
  await writeFile(path.join(proposedDir(root, agent), name, "SKILL.md"), markdown);
  return readProposal(root, agent, name);
}

export async function dismissProposal(root: string, agent: string, name: string) {
  await readProposal(root, agent, name);
  await rm(path.join(proposedDir(root, agent), name), { recursive: true });
}

/** Move the skill into the project library, credit the agent in the lock, and add it to that agent's profile. */
export async function acceptProposal(root: string, agent: string, name: string) {
  const { description, text } = await readProposal(root, agent, name);
  const markdown = skillDocument(name, description, text);
  if (!(await installSkill(root, "project", name, markdown, undefined, `agent:${agent}`)))
    throw new Error(`"${name}" is already a project skill`);
  const profile = await readProfile(root, agent);
  await writeProfile(root, agent, { ...profile, skills: [...profile.skills, `project/${name}`] });
  await rm(path.join(proposedDir(root, agent), name), { recursive: true });
  await syncSkills(root);
}
