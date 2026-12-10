import { type RefObject, useEffect, useRef } from "react";

/** Within this many px of the end counts as reading the newest message. */
const SLACK = 48;

export function atBottom(box: { scrollHeight: number; scrollTop: number; clientHeight: number }) {
  return box.scrollHeight - box.scrollTop - box.clientHeight < SLACK;
}

/**
 * Keeps a scroller at its end while its content grows or it shrinks, but only while the reader is already there: scrolling
 * up to reread stops the follow, and scrolling back down resumes it. `follow()` resumes it on purpose.
 */
export function useFollowBottom(
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
) {
  const following = useRef(true);
  useEffect(() => {
    const box = scroller.current;
    const inner = content.current;
    if (!box || !inner) return;
    const onScroll = () => {
      following.current = atBottom(box);
    };
    const observer = new ResizeObserver(() => {
      if (following.current) box.scrollTop = box.scrollHeight;
    });
    box.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(inner);
    observer.observe(box);
    return () => {
      box.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [scroller, content]);
  return {
    follow() {
      following.current = true;
      const box = scroller.current;
      if (box) box.scrollTop = box.scrollHeight;
    },
  };
}
