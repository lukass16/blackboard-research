import type { RosterState } from "../protocol.js";
import { ApiError, type ControlPlane } from "../remote/api.js";
import type { RosterSummary } from "../remote/wire.js";
import type { LiveRoster, openRosterHistory } from "./history.js";

/**
 * A project's team and the account's rosters. Every call here reaches the platform, so each says so plainly
 * when nobody is signed in. A stale save is reported, never merged: the person picks "save as the next
 * version" or "save as new".
 */

/** The signed-in account's client, or nothing when nobody is signed in. */
export type RosterAccount = () => Promise<{ remote: ControlPlane } | undefined>;

type History = ReturnType<typeof openRosterHistory>;

/** The graph name rule: what the platform accepts as a roster name. */
const ROSTER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function openRosterRemote(input: {
  history: History;
  account: RosterAccount;
  live: () => LiveRoster;
}) {
  const { history, account, live } = input;

  async function client() {
    const signedIn = await account();
    if (!signedIn) throw new Error("Not signed in. Run `lilac login`.");
    return signedIn.remote;
  }

  return {
    /** The account's rosters, one card each. */
    async list(): Promise<RosterSummary[]> {
      return (await client()).rosters();
    },

    /** The project's team state, plus the account roster's newest version when it can be learned. */
    async state(): Promise<RosterState> {
      const { from } = await history.team();
      if (from) {
        const found = await client()
          .then((remote) => remote.rosters())
          .then((all) => all.find((roster) => roster.name === from.name)?.version)
          .catch(() => undefined);
        history.setLatest(found);
      }
      return history.state();
    },

    /**
     * Save the project's team to the account. `baseVersion` is the version it was read at: the next version
     * of that roster, or 0 for a new roster. A new roster remembers the one this team came from. When
     * another save got in first, nothing is saved and `stale` is the version now on the account.
     */
    async save(params: {
      name: string;
      baseVersion: number;
      note?: string;
    }): Promise<{ state: RosterState; stale?: number }> {
      const { name, baseVersion, note } = params;
      if (!ROSTER_NAME.test(name))
        throw new Error("A roster name is letters, digits, dots, dashes and underscores, up to 64.");
      const remote = await client();
      const { snapshot, from } = await history.team();
      try {
        const { version } = await remote.saveRoster(name, {
          baseVersion,
          snapshot,
          ...(note ? { note } : {}),
          ...(baseVersion === 0 && from ? { forkOf: { name: from.name, version: from.version } } : {}),
        });
        await history.markSaved({ name, version });
      } catch (error) {
        if (error instanceof ApiError && error.code === "stale")
          return { state: await history.state(), stale: error.version ?? 0 };
        throw error;
      }
      return { state: await history.state() };
    },

    /**
     * Replace the team with an account roster (its newest version, or `version`). The old team stays in the
     * history. Used to pick a roster, to pull a newer version, and to reset to the version the project started from.
     */
    async pull(params: { name: string; version?: number }): Promise<RosterState> {
      const { name, version } = params;
      const remote = await client();
      const roster = await remote.getRoster(name, version).catch((error: unknown) => {
        if (error instanceof ApiError && error.code === "not_found")
          throw new Error(
            version
              ? `${name} v${version} is no longer kept. The account keeps the last 10.`
              : `No roster ${name}.`,
          );
        throw error;
      });
      const { from } = await history.team();
      const verb = from?.name !== name ? "Picked" : from.version === roster.version ? "Reset to" : "Pulled";
      await history.apply(roster.snapshot, `${verb} ${name} v${roster.version}`, live(), {
        name,
        version: roster.version,
      });
      if (!version) history.setLatest(roster.version);
      return history.state();
    },
  };
}
