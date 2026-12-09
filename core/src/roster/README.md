# Roster

A **roster** is a saved team of agents. A project's team lives in its own files (`lilac.toml` and `.lilac/profiles/`), and a roster is copied in or out of them, never linked live. This folder is the project side.

## Snapshot

One shape, a **snapshot** (`RosterSnapshot` in `protocol.ts`), is the whole team at one moment: each agent's `[[agent]]` row and profile text, plus the `SKILL.md` of each assigned skill that does not ship with Lilac.

```text
snapshot.ts   readSnapshot, applySnapshot, checkSnapshot, snapshotHash
```

| Function | Does |
| --- | --- |
| `readSnapshot(root)` | The project's files as a snapshot. The profile is `formatProfile(parseProfile(file))`, or `""` when the agent has no file, so the same team always gives the same text and hash |
| `applySnapshot(root, snapshot)` | Makes the files say that team. The snapshot is checked first (`rosterFromConfig`, `parseProfile`, skill text), and a bad one writes nothing. It is idempotent: a second run changes nothing, so a crash half way is finished by running it again |
| `snapshotHash(snapshot)` | SHA-256 over key-sorted JSON, so a snapshot that went through a database hashes the same. A project is "edited" when its hash differs from the one its roster had |

Rules of apply: a skill the project already has is kept, only `SKILL.md` travels, a skill that ships with Lilac is not carried, and the profile of an agent that left is removed. The old team is not lost: history keeps it as a snapshot.

## History

`.lilac/roster.json` is this project's side of its team. Git ignores it, and the running team is still read only from the files above.

```ts
type ProjectRoster = {
  from?: { name: string; version: number; sha: string }; // the account roster this team came from
  apply?: RosterSnapshot; // a team waiting to be applied
  history: { at: number; note: string; snapshot: RosterSnapshot }[]; // newest last, at most 10
};
```

```text
state.ts     the file, recordChange (coalescing, cap), describeChange, finishPendingApply
history.ts   openRosterHistory: the watcher, one write queue, apply, restore
live.ts      swap a running channel to a new team
graphs.ts    cloneRosterGraphs: bring this machine the graphs a team names
```

- **One writer.** The watcher on `lilac.toml` and `.lilac/profiles/` is the only place an edit is recorded, so an agent edit, a hand edit and `propose_agent` all count with no hook at each call. A change equal to the newest entry is skipped. A change within 10 minutes of the newest entry replaces it (never the first entry), and a change that undoes the entry before it removes the newest.
- **Apply.** `apply` and `restore` write the team to `apply` first, then the files, then swap the running channel, then record an entry and clear `apply`. A crash in between is finished by `finishPendingApply`, which `main.ts` runs before it reads the project. That is also how the launcher hands a team to a new project (A5).
- **Live swap.** An apply is refused while any agent is in a turn, or while an open thread has a participant the new team lacks. Agents that stay keep their sessions unless their launch changed (`launchChanged`). Agents that leave close their session, and their checkout stays.
- **Over the wire.** `roster/state` and `roster/restore` answer with a `RosterState` (notes and agent colors, not profile texts), and `roster/changed` pushes it.

## Account rosters

`remote.ts` is the project's side of the platform's `/v1/rosters` (wire contract section 10, calls in `core/src/remote/api.ts`). Signed out, the team and its history work and these calls say `Not signed in. Run \`lilac login\`.`

| Call | Does |
| --- | --- |
| `roster/list` | The account's rosters, one card each |
| `roster/save` `{ name, baseVersion }` | The team becomes the next version of `name` (`baseVersion` is the version it was read at), or a new roster at `baseVersion` 0, which remembers where the team came from (`forkOf`). Another save in between answers `stale` with the version now on the account. Nothing is merged: retry on that version ("Save as v6") or save under a new name |
| `roster/pull` `{ name, version? }` | Replaces the team with the roster (newest, or `version`) and records the old team in history. It picks a roster, pulls an update (`Pulled`), and resets to the version the project started from (`Reset to`) |
| `roster/state` | Gains `edited` (the team's hash differs from `from.sha`) and `latest` (the account's newest version of `from.name`, when signed in) |

"Edited" is never stored. `from.sha` is the hash of the team as the files read it right after the copy, so a team just picked is in sync.

## New project from a roster

The launcher (desktop shell) ships a thin copy of the core, so it never applies a team. `createProject(root, name, roster)` in `core/src/scaffold.ts` writes the starter files plus `.lilac/roster.json` with `from` (name, version, empty `sha`) and `apply` (the snapshot). The core finishes it when the project opens (`finishPendingApply`), sets `sha` from the team as read back, and records `Picked name vN`. A roster the account no longer has fails the create, before any file is made.

## Graphs

A roster carries graph names (on each profile), never rows. After the files say the team, `cloneRosterGraphs` (`graphs.ts`) checks each name once: a graph this machine already has is left alone, since graph sync owns its rows. A graph it lacks is cloned from the account, a project graph into `.lilac/graphs/` and a `personal:` one into the app folder. It runs before the live swap, so agents start with the graphs they are told about.

A name that cannot be cloned (not on the account, or nobody is signed in) does not stop the apply. It stays on the profile, so saving the team later loses nothing, and the history line says so: `Picked theory-team v3. Cloned graphs: reading. Graphs not on this account: ghost.` It runs for a live apply (`openRosterHistory`'s `graphs` option) and for a new project (`finishPendingApply`'s), both wired in `main.ts`.
