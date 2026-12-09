import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutTimeline } from "@lilac/core/graph";
import type { GraphFile, Item } from "@lilac/core/protocol";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DetailStrip, GraphPanel, linksOf } from "./GraphWindow";
import { TimelineDrawing } from "./Timeline";
import type { GraphState } from "./use-graph";

function row(id: string, over: Partial<Item> = {}): Item {
  return {
    id,
    list: "items",
    title: `Paper ${id}`,
    kind: "paper",
    links: [`https://example.com/${id}`],
    added: "2026-11-24",
    published: "2024-01-01",
    read: false,
    tags: [],
    suggested_tags: [],
    entities: [],
    interfaces: [],
    cites: [],
    related: [],
    note: "",
    body: "",
    overview: "",
    abstract: "",
    digest: "",
    ...over,
  };
}

// b and c cite a; c and b are related; c is the frontier along with nothing else.
const items = [
  row("a", { published: "2020-01-01", tags: ["biology"], read: true }),
  row("b", { published: "2022-01-01", tags: ["methods"], cites: ["a"], related: ["c"] }),
  row("c", {
    published: "2024-01-01",
    tags: ["methods"],
    cites: ["a"],
    related: ["b"],
    note: "Read section 3.",
  }),
];
const graph: GraphFile = {
  v: 1,
  name: "demo",
  tags: [
    { name: "biology", color: "#2ee6a6", about: "", count: 1 },
    { name: "methods", color: "#3d7bff", about: "", count: 2 },
  ],
  suggested: [],
  items,
  edges: [
    { kind: "cites", from: "b", to: "a" },
    { kind: "cites", from: "c", to: "a" },
    { kind: "related", from: "b", to: "c" },
  ],
  frontier: ["c", "b"],
};

const state = (over: Partial<GraphState> = {}): GraphState => ({
  graphs: [{ name: "demo", items: 3, backlog: 0, about: "", timeline: [] }],
  name: "demo",
  pick: () => {},
  graph,
  error: undefined,
  update: () => undefined,
  move: () => undefined,
  detach: () => undefined,
  openPdf: async () => ".lilac/graphs/demo/.cache/pdfs/a.pdf",
  openOriginal: async () => ".lilac/graphs/demo/.cache/originals/a/a.md",
  addFiles: async () => ({ added: 0, changed: 0, unchanged: 0, failed: [] }),
  makeToken: async () => "block with token",
  handoff: async () => ({ text: "block", site: "https://example.com" }),
  ...over,
});

/** The strip's file actions, doing nothing: tests override the one they watch. */
const idle = {
  onOpenPdf: () => {},
  onOpenOriginal: () => {},
  opening: false,
  confirming: false,
  onConfirmDelete: () => {},
  onDelete: () => {},
};

/** Find a button by its text or aria-label in a component's markup, expanding components like React would. */
function clickButton(node: ReactNode, label: string): boolean {
  if (Array.isArray(node)) return node.some((child) => clickButton(child, label));
  if (!isValidElement(node)) return false;
  const props = node.props as {
    "aria-label"?: string;
    children?: ReactNode;
    onClick?: () => void;
  };
  const text = typeof props.children === "string" ? props.children : undefined;
  if (node.type === "button" && (props["aria-label"] === label || text === label)) {
    props.onClick?.();
    return true;
  }
  const type = node.type;
  const rendered =
    typeof type === "function" ? (type as (next: typeof props) => ReactNode)(props) : props.children;
  return clickButton(rendered, label);
}

test("the window draws one node per row, a ring on the frontier, and a chip per tag", () => {
  const html = renderToStaticMarkup(<GraphPanel {...state()} />);
  assert.equal(html.match(/class="timeline-node"/g)?.length, 3);
  assert.equal(html.match(/class="timeline-ring"/g)?.length, 2);
  assert.equal(html.match(/class="timeline-chip"/g)?.length, 2);
  // Read is filled with the tag color, unread is hollow.
  assert.match(html, /fill="#2ee6a6"/);
  assert.match(html, /fill="var\(--pane\)"/);
  assert.match(html, /3 rows/);
});

test("lanes follow the tags, citations end in an arrow, and a similar topic starts hidden", () => {
  const html = renderToStaticMarkup(<GraphPanel {...state()} />);
  const picture = html.split('class="timeline-legend"')[0] ?? "";
  assert.match(html, />methods</);
  assert.match(html, />biology</);
  assert.equal(picture.match(/data-kind="cites"/g)?.length, 2);
  assert.match(picture, /marker-end="url\(#cites-arrow-/);
  // The similar topic is still a chip, and it starts off when a stronger link exists.
  assert.equal(picture.match(/data-kind="related"/g)?.length ?? 0, 0);
  assert.match(html, /class="timeline-link-key" aria-pressed="false"[^>]*>[\s\S]*similar topic/);
  assert.match(html, /class="timeline-link-key" aria-pressed="true"[^>]*>[\s\S]*cites/);
  assert.doesNotMatch(html, /same concept|similar concept/);
});

test("the picked row's links are labelled with the kind or the shared names", () => {
  const shared: GraphFile = {
    ...graph,
    edges: [
      { kind: "cites", from: "b", to: "a", interfaces: ["MCP"], concepts: ["GRPO"] },
      { kind: "interface", from: "a", to: "c", interfaces: ["MCP"] },
      { kind: "related", from: "b", to: "c" },
    ],
  };
  const timeline = layoutTimeline(shared);
  const html = renderToStaticMarkup(
    <TimelineDrawing
      timeline={timeline}
      shown={new Set(timeline.nodes.map((node) => node.id))}
      selected="b"
      labelled={[]}
      nameAll={false}
      hidden={new Set(["related"])}
      markerId="cites-arrow-test"
    />,
  );
  assert.match(html, /marker-end="url\(#cites-arrow-test-on\)"/);
  assert.match(html, /cites · MCP, GRPO/);
  assert.doesNotMatch(html, /same concept|similar concept/);
  assert.doesNotMatch(html, /data-kind="related"/);
  const fromA = renderToStaticMarkup(
    <TimelineDrawing
      timeline={timeline}
      shown={new Set(timeline.nodes.map((node) => node.id))}
      selected="a"
      labelled={[]}
      nameAll={false}
      markerId="cites-arrow-test"
    />,
  );
  // A shared interface is named by what is shared, not by the kind.
  assert.match(fromA, />MCP</);
  assert.doesNotMatch(fromA, /same interface/);
});

test("no graphs, or none loaded yet, shows an empty state or nothing", () => {
  assert.equal(renderToStaticMarkup(<GraphPanel {...state({ graphs: undefined })} />), "");
  assert.match(renderToStaticMarkup(<GraphPanel {...state({ graphs: [] })} />), /No graph yet/);
});

test("the detail strip shows the row and its edges, and the toggle sends a read update", () => {
  const props = {
    ...idle,
    graph,
    id: "c",
    onUpdate: () => {},
    onArchive: () => {},
    onSelect: () => {},
    onRead: () => {},
    onClose: () => {},
  };
  const html = renderToStaticMarkup(<DetailStrip {...props} />);
  assert.match(html, /Paper c/);
  assert.match(html, /Read section 3\./);
  assert.match(html, /frontier/);
  assert.match(html, /Mark read/);
  assert.match(html, /example\.com\/c/);

  const sent: unknown[] = [];
  const pressed = clickButton(
    DetailStrip({ ...props, onUpdate: (id, patch) => sent.push([id, patch]) }),
    "Mark read",
  );
  assert.equal(pressed, true);
  assert.deepEqual(sent, [["c", { read: true }]]);
});

test("a read row offers Mark unread, and Archive reports the row", () => {
  const archived: string[] = [];
  const sent: unknown[] = [];
  const strip = DetailStrip({
    ...idle,
    graph,
    id: "a",
    onUpdate: (id, patch) => sent.push([id, patch]),
    onArchive: (id) => archived.push(id),
    onSelect: () => {},
    onRead: () => {},
    onClose: () => {},
  });
  assert.equal(clickButton(strip, "Mark unread"), true);
  assert.deepEqual(sent, [["a", { read: false }]]);
  assert.equal(clickButton(strip, "Archive"), true);
  assert.deepEqual(archived, ["a"]);
});

test("an edge lists from the picked row, and its control removes it from the row that holds it", () => {
  assert.deepEqual(
    linksOf(graph, "a").map(({ relation, other }) => `${relation} ${other}`),
    ["cited by b", "cited by c"],
  );
  assert.deepEqual(
    linksOf(graph, "b").map(({ relation, other }) => `${relation} ${other}`),
    ["cites a", "similar topic c"],
  );

  const sent: unknown[] = [];
  const strip = DetailStrip({
    ...idle,
    graph,
    id: "b",
    onUpdate: (id, patch) => sent.push([id, patch]),
    onArchive: () => {},
    onSelect: () => {},
    onRead: () => {},
    onClose: () => {},
    ...idle,
  });
  assert.equal(clickButton(strip, "Remove cites Paper a"), true);
  assert.deepEqual(sent, [["b", { cites: [] }]]);

  // The relation is written on both rows, so both lose it.
  sent.length = 0;
  assert.equal(clickButton(strip, "Remove similar topic Paper c"), true);
  assert.deepEqual(sent, [
    ["b", { related: [] }],
    ["c", { related: [] }],
  ]);
});

test("a shared interface lists with its names and has no remove control", () => {
  const shared: GraphFile = {
    ...graph,
    edges: [{ kind: "interface", from: "a", to: "b", interfaces: ["MCP"], concepts: ["GRPO"] }],
  };
  assert.deepEqual(
    linksOf(shared, "a").map(({ relation, other, names, removal }) => [relation, other, names, removal]),
    [["same interface", "b", ["MCP", "GRPO"], []]],
  );
  const html = renderToStaticMarkup(
    <DetailStrip
      {...idle}
      graph={shared}
      id="a"
      onUpdate={() => {}}
      onArchive={() => {}}
      onSelect={() => {}}
      onRead={() => {}}
      onClose={() => {}}
    />,
  );
  assert.match(html, /same interface/);
  assert.match(html, /MCP, GRPO/);
  assert.doesNotMatch(html, /same concept|similar concept/);
  assert.doesNotMatch(html, /Remove same/);
});

test("the detail strip shows adds, novelty and AI share from meta, and nothing without them", () => {
  const meta = {
    adds: "First sparse method.",
    novelty: "new",
    novelty_note: "Beats prior work.",
    pangram_ai: "0.042",
    pangram_label: "Human Written",
  };
  const noop = {
    ...idle,
    onUpdate: () => {},
    onArchive: () => {},
    onSelect: () => {},
    onRead: () => {},
    onClose: () => {},
  };
  const withMeta = { ...graph, items: [row("m", { meta })], edges: [], frontier: [] };
  const html = renderToStaticMarkup(<DetailStrip {...noop} graph={withMeta} id="m" />);
  assert.match(html, /First sparse method\./);
  assert.match(html, /timeline-pill">new</);
  assert.match(html, /Beats prior work\./);
  assert.match(html, /AI text: 4%/);

  const listed = {
    ...graph,
    items: [row("m", { meta: { adds: "- One.\n- Two." } })],
    edges: [],
    frontier: [],
  };
  const listHtml = renderToStaticMarkup(<DetailStrip {...noop} graph={listed} id="m" />);
  assert.match(listHtml, /<li>One\.<\/li><li>Two\.<\/li>/);

  const bare = renderToStaticMarkup(<DetailStrip {...noop} graph={graph} id="c" />);
  assert.doesNotMatch(bare, /Adds|timeline-pill|AI text/);
});

test("a row with an artefact offers Read with its highlight count, and a lilac link is not an anchor", () => {
  const withArtefact: GraphFile = {
    ...graph,
    items: [
      row("p", {
        kind: "artefact",
        links: ["lilac:artefact/a-1"],
        artefact: "artefacts/p.html",
        highlights: [
          { id: "h1", at: "t", kind: "highlight", quote: "q", prefix: "", suffix: "" },
          { id: "h2", at: "t", kind: "highlight", quote: "r", prefix: "", suffix: "" },
        ],
      }),
      row("q"),
    ],
    edges: [],
    frontier: [],
  };
  const props = {
    ...idle,
    graph: withArtefact,
    onUpdate: () => {},
    onArchive: () => {},
    onSelect: () => {},
    onClose: () => {},
  };
  const opened: string[] = [];
  const html = renderToStaticMarkup(<DetailStrip {...props} id="p" onRead={(id) => opened.push(id)} />);
  assert.match(html, /Read<span class="timeline-count">2<\/span>/);
  assert.doesNotMatch(html, /lilac:artefact/);
  assert.equal(
    clickButton(DetailStrip({ ...props, id: "p", onRead: (id) => opened.push(id) }), "Read artefact"),
    true,
  );
  assert.deepEqual(opened, ["p"]);

  // A row with no artefact has nothing to read.
  assert.doesNotMatch(renderToStaticMarkup(<DetailStrip {...props} id="q" onRead={() => {}} />), />Read</);
});

test("a row with a PDF offers Open PDF; a row with an artefact asks twice before Delete", () => {
  const files: GraphFile = {
    ...graph,
    items: [row("p", { artefact: "artefacts/p.html", highlights: [], pdf: true }), row("q")],
    edges: [],
    frontier: [],
  };
  const props = {
    ...idle,
    graph: files,
    onUpdate: () => {},
    onArchive: () => {},
    onSelect: () => {},
    onRead: () => {},
    onClose: () => {},
  };
  const log: string[] = [];
  const strip = (over: Partial<Parameters<typeof DetailStrip>[0]> = {}) =>
    DetailStrip({
      ...props,
      id: "p",
      onOpenPdf: (id) => log.push(`pdf ${id}`),
      onConfirmDelete: (on) => log.push(`confirm ${on}`),
      onDelete: (id) => log.push(`delete ${id}`),
      ...over,
    });

  assert.equal(clickButton(strip(), "Open PDF"), true);
  // The first click only asks; Confirm delete is not offered yet.
  assert.equal(clickButton(strip(), "Delete artefact"), true);
  assert.equal(clickButton(strip(), "Confirm delete"), false);
  assert.equal(clickButton(strip({ confirming: true }), "Cancel"), true);
  assert.equal(clickButton(strip({ confirming: true }), "Confirm delete"), true);
  assert.deepEqual(log, ["pdf p", "confirm true", "confirm false", "delete p"]);

  // A PDF downloading shows it, and a failure is said in place.
  const html = (over: Partial<Parameters<typeof DetailStrip>[0]> = {}) =>
    renderToStaticMarkup(<DetailStrip {...props} id="p" {...over} />);
  assert.match(html({ opening: true }), /disabled="">Opening PDF…</);
  assert.match(html({ pdfProblem: "Not signed in. Run `lilac login`." }), /timeline-problem">Not signed in/);

  // No PDF and no artefact: neither action.
  const bare = renderToStaticMarkup(<DetailStrip {...props} id="q" />);
  assert.doesNotMatch(bare, /Open PDF|Delete artefact/);
});

test("the strip shows the abstract first, and the AI overview only when there is no abstract", () => {
  const strip = (over: Partial<Item>) =>
    renderToStaticMarkup(
      <DetailStrip
        {...idle}
        graph={{ ...graph, items: [row("s", over)], edges: [], frontier: [] }}
        id="s"
        onUpdate={() => {}}
        onArchive={() => {}}
        onSelect={() => {}}
        onRead={() => {}}
        onClose={() => {}}
      />,
    );

  // Both present: the paper's words, labelled Abstract. The AI text is left out.
  const both = strip({ abstract: "We study damping.", overview: "Why damping matters." });
  assert.match(both, /Abstract<\/span><p class="timeline-overview">We study damping\./);
  assert.doesNotMatch(both, /AI-generated|Why damping matters/);

  // Only an overview: shown, and said to be AI-generated.
  assert.match(
    strip({ overview: "Why damping matters." }),
    /AI-generated<\/span><p class="timeline-overview">Why damping matters\./,
  );

  // Neither: nothing to show.
  assert.doesNotMatch(strip({}), /Abstract|AI-generated|timeline-summary/);
});

test("the graph is the default view, and the switch offers all three", () => {
  const html = renderToStaticMarkup(<GraphPanel {...state()} />);
  assert.match(html, /aria-label="Graph of the rows"/);
  assert.match(html, /aria-label="Graph"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Graph"/);
  for (const label of ["Graph", "Timeline", "Table"]) assert.match(html, new RegExp(`aria-label="${label}"`));
});

test("a row that is a file shows its name and size, offers Open file, and has no raw file: link", () => {
  const filed: GraphFile = {
    ...graph,
    items: [
      row("f", {
        kind: "doc",
        links: ["file:notes/plan.md"],
        original: { path: "notes/plan.md", type: "text/markdown", bytes: 2048 },
      }),
    ],
    edges: [],
    frontier: [],
  };
  const log: string[] = [];
  const strip = (over: Partial<Parameters<typeof DetailStrip>[0]> = {}) => (
    <DetailStrip
      {...idle}
      graph={filed}
      id="f"
      onUpdate={() => {}}
      onArchive={() => {}}
      onSelect={() => {}}
      onRead={() => {}}
      onClose={() => {}}
      onOpenOriginal={(id) => log.push(id)}
      {...over}
    />
  );
  const html = renderToStaticMarkup(strip());
  assert.match(html, /notes\/plan\.md · 2 KB/);
  assert.doesNotMatch(html, /href="file:/);
  assert.equal(clickButton(strip(), "Open file"), true);
  assert.deepEqual(log, ["f"]);
  assert.match(renderToStaticMarkup(strip({ opening: true })), /disabled="">Opening file…</);
  // A row that is not a file has no such button.
  assert.doesNotMatch(
    renderToStaticMarkup(
      <DetailStrip
        {...idle}
        graph={graph}
        id="a"
        onUpdate={() => {}}
        onArchive={() => {}}
        onSelect={() => {}}
        onRead={() => {}}
        onClose={() => {}}
      />,
    ),
    /Open file/,
  );
});
