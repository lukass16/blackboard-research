/**
 * The Knowledge window from the first demo, opened from the chat. It runs on that demo's clock in its
 * Knowledge state, so the library builds, A-Lab's claims land, the correction arrives and the lenses breathe
 * as they did. Lenses regroup the same nodes; a switch tweens every node to its new place.
 */

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { S } from "./a-lab/script";
import { ClockProvider } from "./clock";
import type { Lens } from "./graph-layout";
import { KnowledgeWindow } from "./KnowledgeWindow";

/** Opens the Knowledge window, at a node if one is named. */
export const GraphOpenContext = createContext<(node?: string) => void>(() => {});
export const useOpenGraph = () => useContext(GraphOpenContext);

export function LibraryWindow({
  run,
  initial,
  origin,
  reduced,
  onShowPassage,
  onClose,
}: {
  /** A new number each time the window opens, so its timeline plays again. */
  run: number;
  initial?: string;
  origin: string;
  reduced: boolean;
  onShowPassage: (passage: string) => void;
  onClose: () => void;
}) {
  const [lens, setLens] = useState<Lens>("papers");
  const [selected, setSelected] = useState(initial);
  const demo = useMemo(() => ({ state: S.knowledge, run, knowledge: true }), [run]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (selected) setSelected(undefined);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, onClose]);
  return (
    <ClockProvider demo={demo} reduced={reduced}>
      <KnowledgeWindow
        state={S.knowledge}
        lens={lens}
        origin={origin}
        selected={selected}
        onLens={setLens}
        onSelect={setSelected}
        onClose={onClose}
        onShowPassage={onShowPassage}
      />
    </ClockProvider>
  );
}
