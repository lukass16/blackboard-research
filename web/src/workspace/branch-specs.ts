import type { ResearchGraph, Source } from "@lilac/core/protocol";
import type { TreeSpec } from "./tree-layout";

/** Settled work is filled in; open work stays an outline (same rule as the research graph view). */
const settled = (status: string) => ["answered", "done", "accepted"].includes(status);

/** The project's knowledge: questions with their findings, and the sources it reads. */
export function knowledgeSpec(
  graph: ResearchGraph | undefined,
  sources: Source[],
  project: string,
): TreeSpec[] {
  const questions = graph?.questions ?? [];
  const root: TreeSpec = { key: "project", label: project, title: project, size: "large", filled: true };
  return [
    root,
    ...questions.flatMap(({ question, tasks, abandoned }) => [
      {
        key: `question:${question.id}`,
        parent: "project",
        owner: question.id,
        label: question.summary,
        title: question.summary,
        size: "large" as const,
        filled: settled(question.status),
        dashed: abandoned,
      },
      ...tasks.flatMap(({ findings }) =>
        findings.map((finding) => ({
          key: `finding:${finding.id}`,
          parent: `question:${question.id}`,
          owner: question.id,
          label: finding.summary,
          title: finding.summary,
          size: "small" as const,
          filled: settled(finding.status),
          dashed: abandoned,
        })),
      ),
    ]),
    ...(sources.length > 0
      ? [
          {
            key: "sources",
            parent: "project",
            label: "Sources",
            title: "Sources",
            size: "medium" as const,
            filled: false,
          },
          ...sources.map((source) => ({
            key: `source:${source.id}`,
            parent: "sources",
            label: source.title,
            title: source.title,
            size: "small" as const,
            filled: true,
          })),
        ]
      : []),
  ];
}
