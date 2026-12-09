import assert from "node:assert/strict";
import { test } from "node:test";
import type { SyncPlacement } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { PlacementField, placedOn } from "./AgentPlacement";

const placement: SyncPlacement = {
  machine: "mac",
  home: "mac",
  placements: { Gpu: "cluster" },
  machines: [
    { id: "mac", name: "Mac", environment: false, online: true },
    { id: "cluster", name: "Cluster", environment: true, online: true },
    { id: "box", name: "Box", environment: true, online: true },
  ],
};

test("badges name the machine each placed agent runs on, and are empty without sync", () => {
  assert.deepEqual(placedOn(placement), { Gpu: "Cluster" });
  assert.deepEqual(placedOn(null), {});
});

test("the picker offers home and the environments, with the placed one chosen", () => {
  const html = renderToStaticMarkup(<PlacementField placement={placement} agent="Gpu" onPlace={() => {}} />);
  assert.match(html, /Runs on/);
  assert.match(html, /<option value="">Home \(Mac\)<\/option>/);
  assert.match(html, /<option value="cluster" selected="">Cluster<\/option>/);
  assert.match(html, /<option value="box">Box<\/option>/);
  // The Mac is not an environment, so it is only ever home.
  assert.equal(html.includes('value="mac"'), false);
});

test("an unplaced agent shows home, and the lead cannot be moved", () => {
  const home = renderToStaticMarkup(
    <PlacementField placement={placement} agent="Theory" onPlace={() => {}} />,
  );
  assert.match(home, /<option value="" selected="">Home/);
  const lead = renderToStaticMarkup(
    <PlacementField placement={placement} agent="Lead" coordinator onPlace={() => {}} />,
  );
  assert.match(lead, /<select[^>]*disabled=""/);
  assert.match(lead, /The lead runs at home/);
});
