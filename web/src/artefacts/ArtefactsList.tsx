import type { ArtefactEntry } from "@lilac/core/protocol";
import { Icon } from "../shell/Icon";
import { shortAgo } from "../workspace/chat";

/**
 * The project's artefacts as the sidebar's Artefacts section, styled like the agents: one row per artefact
 * with its title, who made it, and when. A click opens it. The section's pane title folds it.
 */
export function ArtefactsList({
  entries,
  active,
  onOpen,
}: {
  entries: ArtefactEntry[];
  active?: string;
  onOpen: (path: string) => void;
}) {
  return (
    <ul className="sidebar-artefacts" aria-label="Artefacts">
      {entries.map((entry) => (
        <li key={entry.path}>
          <button
            type="button"
            className={entry.path === active ? "artefact-line active" : "artefact-line"}
            title={entry.path}
            onClick={() => onOpen(entry.path)}
          >
            <span className="artefact-line-icon" aria-hidden="true">
              <Icon name={entry.type === "view" ? "eye" : "artefact"} size={13} />
            </span>
            <span className="artefact-line-title">{entry.title}</span>
            <span className="artefact-line-meta">
              {[entry.createdBy, shortAgo(entry.modifiedAt)].filter(Boolean).join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
