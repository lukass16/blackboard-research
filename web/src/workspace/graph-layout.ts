import type { GraphQuestion } from "@lilac/core/protocol";

/**
 * Where everything sits in the research graph. Pure geometry, no React: the view just draws it.
 * A tree from the top down: the project, its questions, their tasks, what each task found.
 * Leaves take one slot each, and a parent sits over the middle of its children.
 * A short caption hangs under each node, and branches leave from under the caption.
 */

const SLOT = 132; // width of one leaf
const PAD = 40;
const ROOT_Y = 34;
const LEVEL = 128; // vertical step between levels
const CAPTION_CHARS = 20;
const CAPTION_LINES = 2;
const LINE_HEIGHT = 13;

/** Size tells the kind: the root and questions are large, tasks medium, findings small. */
const RADIUS = { root: 8, question: 8, task: 5, finding: 3.5 };

export type GraphNode = {
  /** `kind:id`. The question view marks the same item with this key, so a click can scroll to it. */
  key: string;
  kind: keyof typeof RADIUS;
  x: number;
  y: number;
  r: number;
  lines: string[]; // the caption, wrapped and clipped
  title: string; // the full text, for the tooltip
  /** Question: open, answered, or abandoned. Task: open or done. Finding: proposed or accepted. */
  state: string;
  /** The question view that opening this node shows. Empty for the root, which opens nothing. */
  question: string;
  /** Muted and dashed: the question's branch was left unmerged. */
  abandoned: boolean;
};

export type GraphEdge = { key: string; d: string; kind: "tree" | "derived" | "related"; abandoned: boolean };

export type GraphLayout = { width: number; height: number; nodes: GraphNode[]; edges: GraphEdge[] };

export function layoutGraph(questions: GraphQuestion[], projectName = "Project"): GraphLayout {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const questionX = new Map<string, number>();
  let slot = 0;
  const leafX = () => PAD + SLOT * slot++ + SLOT / 2;
  const middle = (xs: number[]) => ((xs[0] ?? 0) + (xs.at(-1) ?? 0)) / 2;
  const levelY = (level: number) => ROOT_Y + LEVEL * level;

  const root = node("root", "project", "", 0, levelY(0), projectName, "", false);
  nodes.push(root);
  const questionNodes: GraphNode[] = [];

  for (const { question, tasks, abandoned } of questions) {
    const taskXs: number[] = [];
    const taskNodes = tasks.map(({ task, findings }) => {
      const findingXs = findings.map(leafX);
      const x = findings.length > 0 ? middle(findingXs) : leafX();
      taskXs.push(x);
      const taskNode = node("task", task.id, question.id, x, levelY(2), task.summary, task.status, abandoned);
      nodes.push(taskNode);
      findings.forEach((finding, index) => {
        const findingNode = node(
          "finding",
          finding.id,
          question.id,
          findingXs[index] ?? x,
          levelY(3),
          finding.summary,
          finding.status,
          abandoned,
        );
        nodes.push(findingNode);
        edges.push(branch(taskNode, findingNode, abandoned));
      });
      return taskNode;
    });

    const x = tasks.length > 0 ? middle(taskXs) : leafX();
    const questionNode = node(
      "question",
      question.id,
      question.id,
      x,
      levelY(1),
      question.summary,
      question.status,
      abandoned,
    );
    nodes.push(questionNode);
    questionX.set(question.id, x);
    questionNodes.push(questionNode);
    for (const taskNode of taskNodes) edges.push(branch(questionNode, taskNode, abandoned));
  }

  // The root sits over its questions, so its branches are drawn once their places are known.
  root.x = questionNodes.length > 0 ? middle(questionNodes.map((item) => item.x)) : PAD + SLOT / 2;
  for (const questionNode of questionNodes) edges.push(branch(root, questionNode, questionNode.abandoned));

  // Related and derived questions arc over the question row.
  for (const { question, abandoned } of questions) {
    const from = questionX.get(question.id);
    if (from === undefined) continue;
    for (const [kind, ids] of [
      ["derived", question.derived],
      ["related", question.related],
    ] as const) {
      for (const id of ids) {
        const to = questionX.get(id);
        if (to === undefined || (kind === "related" && id < question.id)) continue;
        const y = levelY(1) - RADIUS.question;
        edges.push({
          key: `${kind}:${question.id}>${id}`,
          kind,
          abandoned,
          d: `M${from} ${y}Q${(from + to) / 2} ${y - 44} ${to} ${y}`,
        });
      }
    }
  }

  const deepest = Math.max(...nodes.map((item) => item.y + captionHeight(item)));
  return { width: PAD * 2 + SLOT * Math.max(slot, 1), height: deepest + PAD / 2, nodes, edges };
}

function node(
  kind: GraphNode["kind"],
  id: string,
  question: string,
  x: number,
  y: number,
  text: string,
  state: string,
  abandoned: boolean,
): GraphNode {
  return {
    key: `${kind}:${id}`,
    kind,
    x,
    y,
    r: RADIUS[kind],
    lines: wrap(text),
    title: text,
    state,
    question,
    abandoned,
  };
}

function captionHeight(item: GraphNode) {
  return item.r + 8 + item.lines.length * LINE_HEIGHT;
}

/** A smooth curve from under the parent's caption down to the top of the child. */
function branch(parent: GraphNode, child: GraphNode, abandoned: boolean): GraphEdge {
  const y1 = parent.y + captionHeight(parent);
  const y2 = child.y - child.r;
  const bend = (y1 + y2) / 2;
  return {
    key: `${parent.key}>${child.key}`,
    kind: "tree",
    abandoned,
    d: `M${parent.x} ${y1}C${parent.x} ${bend} ${child.x} ${bend} ${child.x} ${y2}`,
  };
}

/** Break on spaces into short lines. Text that runs past the last line ends in an ellipsis. */
export function wrap(text: string): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && `${line} ${word}`.length > CAPTION_CHARS) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, CAPTION_LINES).map((text) => fit(text));
  if (lines.length > CAPTION_LINES) shown[CAPTION_LINES - 1] = fit(`${shown[CAPTION_LINES - 1]}…`);
  return shown;
}

function fit(text: string) {
  return text.length > CAPTION_CHARS ? `${text.slice(0, CAPTION_CHARS - 1)}…` : text;
}
