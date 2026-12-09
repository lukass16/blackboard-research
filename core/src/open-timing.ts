/**
 * Opt-in timing of opening a project: `LILAC_TRACE_OPEN=1` prints one line per phase to stderr.
 * Off by default, so a normal run pays one env check and prints nothing.
 */

const enabled = process.env.LILAC_TRACE_OPEN === "1";

/** Run `work`, and log how long it took and when it ended (ms since the core process started). */
export async function timed<T>(phase: string, work: () => Promise<T> | T): Promise<T> {
  if (!enabled) return work();
  const start = performance.now();
  try {
    return await work();
  } finally {
    const end = Math.round(performance.now());
    const took = String(Math.round(performance.now() - start)).padStart(6);
    console.error(`[open] ${phase.padEnd(28)} ${took} ms  (ends at +${end} ms)`);
  }
}

/** Log a point in time, such as "listening", relative to core process start. */
export function mark(label: string) {
  if (enabled) console.error(`[open] ${label.padEnd(28)} at +${Math.round(performance.now())} ms`);
}
