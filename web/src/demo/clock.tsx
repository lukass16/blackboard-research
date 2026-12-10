/**
 * One clock for the whole demo. It counts ms since the current state was entered and ticks once per frame.
 * Components subscribe to a cue or a progress value, so they re-render only when that value changes:
 * a cue flips once, a progress value moves only while its window is open.
 */

import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from "react";
import { type Cue, cueAt, type Demo, progressAt } from "./machine";

type Clock = {
  demo: Demo;
  /** ms since the state was entered. Infinity with reduced motion, so every timeline shows its end. */
  elapsed: () => number;
  subscribe: (listener: () => void) => () => void;
};

const ClockContext = createContext<Clock | null>(null);

export function ClockProvider({
  demo,
  reduced,
  children,
}: {
  demo: Demo;
  reduced: boolean;
  children: ReactNode;
}) {
  // A new run (a state entered or replayed) restarts the count.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the run is what restarts the clock
  const clock = useMemo<Clock>(() => {
    const started = performance.now();
    const listeners = new Set<() => void>();
    let frame = 0;
    // Read once per frame: React re-reads a snapshot to check it is stable, so it must not move mid-frame.
    let elapsed = 0;
    const tick = () => {
      elapsed = performance.now() - started;
      for (const listener of listeners) listener();
      frame = requestAnimationFrame(tick);
    };
    return {
      demo,
      elapsed: () => (reduced ? Number.POSITIVE_INFINITY : elapsed),
      subscribe: (listener) => {
        listeners.add(listener);
        if (listeners.size === 1) frame = requestAnimationFrame(tick);
        return () => {
          listeners.delete(listener);
          if (!listeners.size) cancelAnimationFrame(frame);
        };
      },
    };
  }, [demo.state, demo.run, reduced]);
  return <ClockContext value={clock}>{children}</ClockContext>;
}

export function useClock() {
  const clock = useContext(ClockContext);
  if (!clock) throw new Error("useClock outside ClockProvider");
  return clock;
}

/** Whether a moment of a state's timeline has come. `past` means it played in an earlier state. */
export function useCue(state: number, at: number): Cue {
  const clock = useClock();
  return useSyncExternalStore(clock.subscribe, () => cueAt(clock.demo.state, clock.elapsed(), state, at));
}

/** 0 to 1 across a window of a state's timeline. */
export function useProgress(state: number, at: number, duration: number): number {
  const clock = useClock();
  return useSyncExternalStore(clock.subscribe, () =>
    progressAt(clock.demo.state, clock.elapsed(), state, at, duration),
  );
}

/** The newest moment of the current state that has come, from a list in time order. */
export function useLatest<T extends { state: number; at: number }>(items: T[]): T | undefined {
  const clock = useClock();
  return useSyncExternalStore(clock.subscribe, () => latest(items, clock.demo.state, clock.elapsed()));
}

export function latest<T extends { state: number; at: number }>(items: T[], state: number, elapsed: number) {
  return items.findLast((item) => item.state === state && item.at <= elapsed);
}

/** Text that types out from `at`, about 45 characters a second. */
export function useTyped(state: number, at: number, text: string, perSecond = 45): string {
  const progress = useProgress(state, at, (text.length / perSecond) * 1000);
  return progress >= 1 ? text : text.slice(0, Math.floor(text.length * progress));
}

/** Motion's `initial`: none for something that played in an earlier state, so it shows at its end frame. */
export const enterFrom = <T,>(cue: Cue, from: T): T | false => (cue === "past" ? false : from);
