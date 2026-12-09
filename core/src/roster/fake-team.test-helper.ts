import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeProfile } from "../profiles/store.js";
import { createSkill } from "../skills/library.js";

/** A two-agent team: a coordinator with no profile file, and Theory with a profile that assigns a skill. */
export const TEAM_TOML = `[[agent]]
name = "Lead"
role = "Coordinator"
harness = "claude-code"
color = "#e6e6e6"
coordinator = true

[[agent]]
name = "Theory"
role = "Theory"
harness = "codex"
model = "gpt-5"
effort = "high"
color = "#8eb4d4"
coordinator = false
`;

/** A scratch project with that team, and the app skill folder it should use. */
export async function teamProject(appDir?: string) {
  appDir ??= await mkdtemp(path.join(tmpdir(), "lilac-roster-app-"));
  const root = await mkdtemp(path.join(tmpdir(), "lilac-roster-"));
  await writeFile(path.join(root, "lilac.toml"), TEAM_TOML);
  await createSkill(
    root,
    { name: "lab-notes", description: "How to write notes.", body: "One sentence.", scope: "project" },
    appDir,
  );
  await writeProfile(root, "Theory", {
    traits: ["clear"],
    skills: ["project/lab-notes"],
    body: "Use the lab names.",
  });
  return { root, appDir };
}

/** An empty project folder beside it. */
export const emptyProject = () => mkdtemp(path.join(tmpdir(), "lilac-roster-"));

export const removeAll = (...dirs: string[]) =>
  Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
