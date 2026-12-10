/**
 * The two claims and their nearest neighbours in the lab's library, small enough to sit in a reply.
 * Each link is drawn in its kind's line, and the legend under it names the kinds.
 */

type MiniNode = {
  id: string;
  label: string;
  x: number;
  y: number;
  kind: "claim" | "paper" | "lab";
  tone?: string;
};

const NODES: MiniNode[] = [
  { id: "c1", label: "C1", x: 136, y: 112, kind: "claim", tone: "partial" },
  { id: "c2", label: "C2", x: 264, y: 112, kind: "claim", tone: "fail" },
  { id: "xrdaa", label: "XRD-AutoAnalyzer", x: 52, y: 40, kind: "paper" },
  { id: "dara", label: "Dara", x: 172, y: 28, kind: "paper" },
  { id: "arrows", label: "ARROWS3", x: 44, y: 180, kind: "paper" },
  { id: "prx", label: "PRX Energy critique", x: 200, y: 196, kind: "paper" },
  { id: "gnome", label: "GNoME", x: 330, y: 36, kind: "paper" },
  { id: "h1", label: "Our hypothesis", x: 350, y: 184, kind: "lab" },
];

type Kind = "support" | "conflict" | "qualify" | "depend";

const EDGES: { from: string; to: string; kind: Kind }[] = [
  { from: "c1", to: "xrdaa", kind: "depend" },
  { from: "dara", to: "c1", kind: "qualify" },
  { from: "arrows", to: "c1", kind: "support" },
  { from: "prx", to: "c1", kind: "conflict" },
  { from: "prx", to: "c2", kind: "conflict" },
  { from: "c2", to: "gnome", kind: "depend" },
  { from: "h1", to: "c2", kind: "depend" },
];

const LEGEND: { kind: Kind; label: string; verb: string }[] = [
  { kind: "support", label: "Supports", verb: "supports" },
  { kind: "conflict", label: "Conflicts", verb: "conflicts with" },
  { kind: "qualify", label: "Qualifies", verb: "qualifies" },
  { kind: "depend", label: "Depends on", verb: "depends on" },
];

const at = (id: string) => NODES.find((node) => node.id === id) as MiniNode;

export function MiniGraph() {
  return (
    <figure className="bb-graph-card">
      <svg className="bb-mini" viewBox="0 0 400 236" role="img" aria-label="How C1 and C2 connect">
        {EDGES.map((edge) => {
          const a = at(edge.from);
          const b = at(edge.to);
          const verb = LEGEND.find((item) => item.kind === edge.kind)?.verb;
          return (
            <path
              key={`${edge.from}-${edge.to}`}
              className={`bb-edge kind-${edge.kind}`}
              d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`}
            >
              <title>{`${a.label} ${verb} ${b.label}`}</title>
            </path>
          );
        })}
        {NODES.map((node) => {
          const claim = node.kind === "claim";
          return (
            <g
              key={node.id}
              className={`bb-mini-node kind-${node.kind}${node.tone ? ` tone-${node.tone}` : ""}`}
            >
              <circle cx={node.x} cy={node.y} r={claim ? 16 : 6} />
              <text
                x={node.x}
                y={claim ? node.y + 4.5 : node.y > 150 ? node.y + 20 : node.y - 12}
                textAnchor="middle"
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        <ul className="bb-legend">
          {LEGEND.map((item) => (
            <li key={item.kind}>
              <svg viewBox="0 0 22 8" aria-hidden="true">
                <path className={`bb-edge kind-${item.kind}`} d="M 1 4 L 21 4" />
              </svg>
              {item.label}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
