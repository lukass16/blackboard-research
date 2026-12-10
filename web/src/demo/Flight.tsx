/**
 * Something carried across the screen: text lifted off the PDF into the channel, or a claim card into a graph.
 * Both ends are read when the moment comes, so the flight starts and lands wherever they are on screen.
 */

import { motion } from "motion/react";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { useCue } from "./clock";

type Box = { left: number; top: number; width: number; height: number };

const boxOf = (selector: string): Box | undefined => {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  return rect && rect.width > 0
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    : undefined;
};

export function Flight({
  state,
  at,
  from,
  to,
  duration = 0.65,
  className,
  children,
}: {
  state: number;
  at: number;
  from: string;
  to: string;
  duration?: number;
  className?: string;
  children: ReactNode;
}) {
  const cue = useCue(state, at);
  const [ends, setEnds] = useState<{ from: Box; to: Box }>();
  const [done, setDone] = useState(false);

  useLayoutEffect(() => {
    if (cue !== "live") return;
    const start = boxOf(from);
    const land = boxOf(to);
    if (start && land) setEnds({ from: start, to: land });
    else setDone(true);
  }, [cue, from, to]);

  if (cue !== "live" || !ends || done) return null;
  return (
    <motion.div
      className={`bb-flight ${className ?? ""}`}
      initial={{ ...ends.from, opacity: 0.2 }}
      animate={{
        left: [ends.from.left, (ends.from.left + ends.to.left) / 2, ends.to.left],
        top: [ends.from.top, Math.min(ends.from.top, ends.to.top) - 40, ends.to.top],
        width: [ends.from.width, (ends.from.width + ends.to.width) / 2, ends.to.width],
        height: [ends.from.height, (ends.from.height + ends.to.height) / 2, ends.to.height],
        opacity: [0.2, 1, 1],
      }}
      transition={{ duration, ease: [0.45, 0, 0.2, 1], times: [0, 0.45, 1] }}
      onAnimationComplete={() => setDone(true)}
    >
      {children}
    </motion.div>
  );
}
