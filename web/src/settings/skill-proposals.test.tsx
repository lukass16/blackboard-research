import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SkillProposalsView } from "./SkillProposals";

const proposal = {
  agent: "Lead",
  name: "run-sweep",
  description: "Run a damping sweep.",
  text: "1. Pick gamma.",
};

test("a proposed skill shows its name, why, how-to, Accept and Dismiss; none shows nothing", () => {
  const html = renderToStaticMarkup(
    <SkillProposalsView proposals={[proposal]} onAccept={() => {}} onDismiss={() => {}} />,
  );
  assert.match(html, /Proposed skills/);
  assert.match(html, /run-sweep/);
  assert.match(html, /Run a damping sweep\./);
  assert.match(html, /1\. Pick gamma\./);
  assert.match(html, />Accept</);
  assert.match(html, />Dismiss</);
  assert.equal(
    renderToStaticMarkup(<SkillProposalsView proposals={[]} onAccept={() => {}} onDismiss={() => {}} />),
    "",
  );
});
