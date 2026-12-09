import { rosterPlanHarness, useAgentAuth } from "../plan-login";
import { Tooltip } from "../shell/Tooltip";
import { useApp } from "../workspace/app-context";
import { rosterStatus } from "./status";

/** The Agents window's edit bar: the team's save state, a login refresh, and adding an agent. */
export function RosterBar() {
  const { roster, rosterState, newAgent, openWindow } = useApp();
  const { refresh } = useAgentAuth();
  const status = rosterState ? rosterStatus(rosterState) : undefined;
  const hasPlanLogin = roster.some((member) => rosterPlanHarness(member.harness) !== null);

  return (
    <div className="roster-bar">
      {/* Opens the Roster window; a dot marks an edited team (amber) or a newer saved version (blue). */}
      {status ? (
        <Tooltip label="Open roster">
          <button
            type="button"
            className="roster-caption"
            onClick={() => openWindow({ kind: "rosterWindow" })}
          >
            <span className="roster-caption-name">{status.title}</span>
            {status.edited ? (
              <span role="img" className="roster-flag edited" aria-label="Edited" />
            ) : status.update ? (
              <span role="img" className="roster-flag update" aria-label="Update available" />
            ) : null}
          </button>
        </Tooltip>
      ) : null}
      <div className="roster-bar-actions">
        {hasPlanLogin ? (
          <button type="button" className="sidebar-refresh" title="Refresh login status" onClick={refresh}>
            Refresh
          </button>
        ) : null}
        <Tooltip label="New agent" place="end">
          <button type="button" className="agent-add" aria-label="New agent" onClick={newAgent} />
        </Tooltip>
      </div>
    </div>
  );
}
