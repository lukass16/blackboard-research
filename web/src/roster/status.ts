import type { RosterState } from "@lilac/core/protocol";

/**
 * How a project's team relates to the account roster it came from. Pure, so the rules are unit-tested.
 * In sync is the quiet state; Edited and an available update are the two flags that can show.
 */
export type RosterStatus = {
  /** `theory-team v3`, or `Not saved` for a team built by hand or from Default. */
  title: string;
  /** The account roster's name, when the team came from one. */
  name?: string;
  edited: boolean;
  /** The newer account version, when there is one. */
  update?: number;
};

export function rosterStatus(state: RosterState | undefined): RosterStatus {
  const from = state?.from;
  if (!state || !from) return { title: "Not saved", edited: false };
  return {
    title: `${from.name} v${from.version}`,
    name: from.name,
    edited: state.edited,
    update: state.latest !== undefined && state.latest > from.version ? state.latest : undefined,
  };
}

/** The flags as words, in the order the chip row shows them. */
export const rosterFlags = (status: RosterStatus) => [
  ...(status.edited ? ["Edited"] : []),
  ...(status.update ? [`v${status.update} available`] : []),
];

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A history line's time: `Today 14:02` for today, `Mon 09:15` within the week, else `12 Oct`. */
export function whenLabel(at: number, now = Date.now()): string {
  const time = new Date(at);
  const today = new Date(now);
  const clock = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
  const days = Math.round(
    (new Date(today.toDateString()).getTime() - new Date(time.toDateString()).getTime()) / 864e5,
  );
  if (days === 0) return `Today ${clock}`;
  if (days > 0 && days < 7) return `${DAYS[time.getDay()]} ${clock}`;
  return time.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
