import { useState } from "react";
import { useSources } from "../editor/sources";
import { GraphList } from "../graph/GraphList";
import { useApp } from "./app-context";
import { BranchGraph } from "./BranchGraph";
import { knowledgeSpec } from "./branch-specs";
import { ProjectSummary } from "./ProjectSummary";
import { TaskTable } from "./TaskTable";

/** Project context: the summary, the tasks as a table, and the research tree when Experimental is on. */
export function ProjectView() {
  const { project, graph, experimental, openQuestion } = useApp();
  const sources = useSources();
  const [archive, setArchive] = useState(false);

  return (
    <div className="project-view">
      <ProjectSummary />
      <TaskTable archive={archive} onArchive={setArchive} />
      <GraphList />
      {experimental ? (
        <section className="project-section project-research">
          <h2>Research</h2>
          <BranchGraph
            label="Research tree"
            specs={knowledgeSpec(graph, sources, project)}
            captions
            onSelect={(node) => {
              if (node.owner) openQuestion(node.owner, node.key);
            }}
          />
        </section>
      ) : null}
    </div>
  );
}
