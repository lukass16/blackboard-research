// Where an artefact shows. `sidebar` is a window in the right-hand dock, beside the chat. `central` is the
// middle column, in place of the conversation (the composer stays). Pure, so the rules are unit-tested.

export type Placement = "sidebar" | "central";

/**
 * Where opening an artefact puts it. `requested` wins (a file opened from Finder is central). Otherwise it
 * stays where the artefact on screen already is, so one the user made central is replaced in place by the
 * next. With nothing on screen it goes to the sidebar.
 */
export const placementForOpen = (shownAt: Placement | undefined, requested?: Placement): Placement =>
  requested ?? shownAt ?? "sidebar";

/** The placement button: central and sidebar swap. */
export const otherPlacement = (placement: Placement): Placement =>
  placement === "sidebar" ? "central" : "sidebar";
