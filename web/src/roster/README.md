# Roster (web)

The UI side of rosters (the core side is `core/src/roster/`). A roster is a saved team of agents on your account. A project's team is a copy: it remembers which roster and version it came from, and is **Edited** once it differs.

```text
status.ts          rosterStatus, rosterFlags, whenLabel: the pure rules for the title and the flags
use-roster.ts      useRosterState: reads `roster/state` and follows `roster/changed`
RosterBar.tsx      the Agents window's edit bar (caption, Refresh, New agent)
RosterWindow.tsx   RosterWindow (calls the core) and RosterView (the picture, no state of its own)
roster.css         the window's styles
```

## States

| State            | Title       | Flag           | Buttons                           |
| ---------------- | ----------- | -------------- | --------------------------------- |
| None             | `Not saved` | none           | Save as new, Change               |
| In sync          | `name vN`   | none           | Save as vN+1, Save as new, Change |
| Edited           | `name vN`   | Edited         | adds Reset (back to `name vN`)    |
| Update available | `name vN`   | `vM available` | adds Pull vM                      |

Signed out, Save and Change are off and the window says how to sign in. History works without an account.

The sidebar Agents section is only the title, its fold and the agent list, plus one quiet button that opens the Agents window. Roster editing lives in that window's `RosterBar`: the title as a caption (one dot when the team is edited, amber, or an update exists, blue; clicking it opens the Roster window, `rosterWindow`), login Refresh, and New agent.

An agent always shows with its own color. The state chips are the only other color. `RosterView` takes everything as props, so every state is rendered in `roster-view.test.tsx`.

## Create project

`RosterChoice` (in `home/CreateProject.tsx`) is the Roster row of the Create project dialog: a select of the account's rosters with the picked team's colors beside it, hidden when signed out or none are saved. It reads `bridge.rosters()` and passes the name to `bridge.create(name, parent, roster)`. The desktop shell reads that roster from the account and `createProject` leaves it as a marker for the core to apply (see `core/src/roster/README.md`).

## Rosters page

`home/Rosters.tsx` is the launcher page next to Environments (footer link `Rosters`, Back returns to the project list). It is the account's saved teams, and a roster is edited inside a project, not here.

| Part            | Does                                                                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RosterGallery` | One card per roster: name, `vN`, the agents as colors, agent count and last change. Duplicate and Delete show on hover, and Delete asks once in place |
| `RosterDetail`  | One roster opened: its team and its versions newest first. Restore saves an old version as the newest one, so nothing is overwritten                  |
| `Rosters`       | Loads through the bridge (`rosters`, `rosterVersions`, `duplicateRoster`, `deleteRoster`, `restoreRoster`). Signed out, it points to Settings         |

The desktop shell does the account calls (`desktop/src/remote.ts`). A duplicate is saved under the first free `name-copy`, `name-copy-2`, and remembers its source (`forkOf`).
