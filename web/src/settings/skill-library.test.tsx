import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { matchingSkills, SkillImportForm, SkillPicker } from "./skill-library";

const library = [
  {
    name: "lilac-research",
    description: "How to record research.",
    source: "lilac",
    scope: "project" as const,
  },
  { name: "lab-notes", description: "How to write notes.", source: "app", scope: "app" as const },
];

test("search keeps a skill whose name or description matches", () => {
  assert.deepEqual(
    matchingSkills(library, "notes").map((skill) => skill.name),
    ["lab-notes"],
  );
  assert.deepEqual(
    matchingSkills(library, "RECORD").map((skill) => skill.name),
    ["lilac-research"],
  );
  assert.equal(matchingSkills(library, "  ").length, 2);
});

test("the picker groups by scope and offers create and import", () => {
  const html = renderToStaticMarkup(
    <SkillPicker skills={library} selected={["project/lilac-research"]} onAdd={() => {}} />,
  );
  assert.match(html, /aria-label="Add skill"/);
  assert.match(html, /aria-label="Search skills"/);
  assert.match(html, /class="skill-picker-scope">Project</);
  assert.match(html, /class="skill-picker-scope">App</);
  assert.match(html, /lilac-research/);
  assert.match(html, /How to record research/);
  assert.match(html, /> Added</);
  assert.match(html, />Create new skill</);
  assert.match(html, />Import</);
  const project = html.indexOf(">Project<");
  const app = html.indexOf(">App<");
  assert.ok(project > -1 && app > project);
});

test("import offers a file chooser only where the shell can name the picked file", () => {
  const desktop = renderToStaticMarkup(
    <SkillImportForm onSubmit={() => {}} pathForFile={() => "/a/SKILL.md"} />,
  );
  assert.match(desktop, /aria-label="Skill file"/);
  const browser = renderToStaticMarkup(<SkillImportForm onSubmit={() => {}} />);
  assert.doesNotMatch(browser, /Skill file/);
  assert.match(browser, /aria-label="Skill path"/);
});
