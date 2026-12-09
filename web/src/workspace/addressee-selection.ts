/**
 * Who the next channel message is for.
 * The composer chips, the agent graph, and the sidebar roster all read this one selection.
 * Plain click replaces it. Ctrl or Cmd toggles a name. Shift extends from the anchor through that name.
 */

/**
 * Who the next send reaches.
 * `implicit` is the untouched coordinator chip.
 * A typed `@` replaces every chip, including a lead a click already chose.
 */
export type AddresseeSelection = { names: string[]; anchor: string; implicit: boolean };

export type AddresseeGesture =
  | { kind: "replace"; name: string }
  | { kind: "toggle"; name: string }
  | { kind: "range"; name: string }
  | { kind: "mentions"; names: string[] }
  | { kind: "remove"; name?: string };

export function defaultAddressees(
  members: readonly { name: string; coordinator: boolean }[],
): AddresseeSelection {
  const lead = members.find((member) => member.coordinator) ?? members[0];
  if (!lead) return { names: [], anchor: "", implicit: true };
  return { names: [lead.name], anchor: lead.name, implicit: true };
}

/** Click, Shift-click, or Ctrl/Cmd-click, as one gesture. Shift wins when both are held. */
export function addresseeGesture(
  event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean },
  name: string,
): AddresseeGesture {
  if (event.shiftKey) return { kind: "range", name };
  if (event.metaKey || event.ctrlKey) return { kind: "toggle", name };
  return { kind: "replace", name };
}

function canonical(order: readonly string[], name: string): string | undefined {
  const key = name.toLowerCase();
  return order.find((item) => item.toLowerCase() === key);
}

function same(a: AddresseeSelection, b: AddresseeSelection): boolean {
  return (
    a.implicit === b.implicit &&
    a.anchor === b.anchor &&
    a.names.length === b.names.length &&
    a.names.every((name, i) => name === b.names[i])
  );
}

function withLead(names: string[], anchor: string, lead: string): AddresseeSelection {
  if (names.length > 0) {
    return { names, anchor: names.includes(anchor) ? anchor : names[0] || anchor, implicit: false };
  }
  if (!lead) return { names: [], anchor: "", implicit: true };
  // Nothing chosen. The coordinator chip is the fallback again, not a second addressee.
  return { names: [lead], anchor: lead, implicit: true };
}

/**
 * Next selection. `order` is the roster, top to bottom, which is also the Shift range.
 * `lead` is the fallback when the selection would otherwise be empty.
 * A typed mention replaces the whole selection, including a lead a click already chose.
 */
export function selectAddressee(
  current: AddresseeSelection,
  gesture: AddresseeGesture,
  order: readonly string[],
  lead: string,
): AddresseeSelection {
  if (gesture.kind === "mentions") {
    const added: string[] = [];
    for (const raw of gesture.names) {
      const name = canonical(order, raw);
      if (name && !added.includes(name)) added.push(name);
    }
    if (added.length === 0) return current;
    // The typed names are the selection. A chip, including an explicit lead, does not stay beside them.
    const anchor = added.includes(current.anchor) ? current.anchor : added[0] || lead;
    const next = { names: added, anchor, implicit: false };
    return same(next, current) ? current : next;
  }
  if (gesture.kind === "remove") {
    if (gesture.name === undefined) {
      const next = lead
        ? { names: [lead], anchor: lead, implicit: true }
        : { names: [], anchor: "", implicit: true };
      return same(next, current) ? current : next;
    }
    const name = canonical(order, gesture.name);
    if (!name) return current;
    return withLead(
      current.names.filter((item) => item !== name),
      current.anchor,
      lead,
    );
  }
  const name = canonical(order, gesture.name);
  if (!name) return current;
  if (gesture.kind === "replace") {
    const next = { names: [name], anchor: name, implicit: false };
    return same(next, current) ? current : next;
  }
  if (gesture.kind === "toggle") {
    const names = current.names.includes(name)
      ? current.names.filter((item) => item !== name)
      : [...current.names, name];
    // The toggled name stays the anchor, even if it just left the selection.
    if (names.length === 0) return withLead(names, name, lead);
    const next = { names, anchor: name, implicit: false };
    return same(next, current) ? current : next;
  }
  const anchor = canonical(order, current.anchor) ?? name;
  const from = order.indexOf(anchor);
  const to = order.indexOf(name);
  const [start, end] = from <= to ? [from, to] : [to, from];
  const next = { names: order.slice(start, end + 1), anchor, implicit: false };
  return same(next, current) ? current : next;
}
