import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Bridge, HomeState } from "./bridge";
import { Home } from "./Home";

const state: HomeState = { projects: [], palette: [], current: undefined };

const bridge = {
  platform: "linux",
  state: async () => state,
  open: async () => ({}),
  tools: async () => [],
  openFolder: async () => ({}),
  setup: async () => ({}),
  create: async () => ({}),
  coreError: async () => undefined,
  editProject: async () => undefined,
  archive: async () => undefined,
  remove: async () => undefined,
  close: async () => undefined,
} satisfies Bridge;

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
  Reflect.deleteProperty(globalThis, "window");
});

test("the landing page offers Settings beside the agent status", () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ guideSeen: true }),
    setItem: () => undefined,
    removeItem: () => undefined,
  } as unknown as Storage;
  globalThis.window = {} as Window & typeof globalThis;
  const html = renderToStaticMarkup(<Home bridge={bridge} state={state} refresh={async () => undefined} />);
  assert.match(html, />Settings</);
  assert.match(html, /Checking agents/);
  assert.match(html, />Open project</);
  assert.match(html, />New project</);
  // No inline name box, and the title uses the UI font (no serif override).
  assert.equal(html.includes("Project name"), false);
  assert.equal(html.includes("Open folder"), false);
  assert.equal(html.includes("api.lilac-research.com"), false);
  assert.equal(html.includes("Sign out"), false);
});

test("a remote project's card names its environment, has no local tools, and cannot open offline", () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ guideSeen: true }),
    setItem: () => undefined,
    removeItem: () => undefined,
  } as unknown as Storage;
  globalThis.window = {} as Window & typeof globalThis;
  const remote = { environment: "mach_1", name: "grace", online: false, path: "/home/me/mnist" };
  const withRemote: HomeState = {
    palette: ["#82a8b0"],
    projects: [
      {
        path: "remote:mach_1:/home/me/mnist",
        name: "mnist",
        color: "#82a8b0",
        missing: false,
        progress: { questions: 0, open: 0, findings: 0 },
        remote,
      },
    ],
  };
  const html = renderToStaticMarkup(
    <Home
      bridge={{ ...bridge, account: async () => ({ server: "", signedIn: true }) }}
      state={withRemote}
      refresh={async () => undefined}
    />,
  );
  assert.match(html, /grace · offline/);
  assert.match(html, /\/home\/me\/mnist/);
  assert.equal(html.includes("Remove"), false);
  assert.equal(html.includes("Edit"), false);
  assert.match(html, /<button type="button" class="card-open" disabled="">/);
  // Signed-in or not, a desktop with accounts offers the Environments view.
  assert.match(html, />Environments</);
});

test("cards offer Edit, Archive and Remove, archived ones leave the main list, and nothing deletes on render", () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ guideSeen: true }),
    setItem: () => undefined,
    removeItem: () => undefined,
  } as unknown as Storage;
  globalThis.window = {} as Window & typeof globalThis;
  let removed = 0;
  const mine = {
    path: "/p/a",
    color: "#82a8b0",
    missing: false,
    progress: { questions: 0, open: 0, findings: 0 },
  };
  const withProjects: HomeState = {
    palette: ["#82a8b0"],
    projects: [
      { ...mine, name: "alpha" },
      { ...mine, path: "/p/b", name: "beta", archived: true },
    ],
  };
  const html = renderToStaticMarkup(
    <Home
      bridge={{ ...bridge, remove: async () => void removed++ }}
      state={withProjects}
      refresh={async () => undefined}
    />,
  );
  assert.match(html, />Edit</);
  assert.match(html, />Archive</);
  assert.match(html, />Remove</);
  assert.match(html, />alpha</);
  assert.equal(html.includes(">beta<"), false);
  assert.match(html, /Archived \(1\)/);
  // Remove only opens a confirmation; the dialog is closed at rest.
  assert.equal(html.includes("Remove project?"), false);
  assert.equal(removed, 0);
});

test("the footer links to Rosters only when the shell can list them", () => {
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ guideSeen: true }),
    setItem: () => undefined,
    removeItem: () => undefined,
  } as unknown as Storage;
  globalThis.window = {} as Window & typeof globalThis;
  const render = (extra: Partial<Bridge>) =>
    renderToStaticMarkup(
      <Home bridge={{ ...bridge, ...extra }} state={state} refresh={async () => undefined} />,
    );
  assert.doesNotMatch(render({}), />Rosters</);
  assert.match(render({ rosters: async () => ({ rosters: [] }) }), />Rosters</);
});
