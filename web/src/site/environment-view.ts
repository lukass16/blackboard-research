/** What the hosted home shows about an environment, derived from the wire shape. Pure, so tests can read it. */
import { PROTOCOL_VERSION } from "@lilac/core/protocol";
import type { Environment } from "@lilac/core/remote-wire";
import { agoText } from "../home/format";

/** The one-line command that brings an offline environment back. */
export const START_COMMAND = "lilac worker";

/** "laptop", "server" or "cloud". A plain machine is told apart by its OS: macOS is a laptop, anything else a server. */
export function kindLabel({ kind, facts }: Pick<Environment, "kind" | "facts">) {
  if (kind !== "machine") return kind;
  if (!facts) return "machine";
  return facts.os === "darwin" ? "laptop" : "server";
}

/** The environment the pane shows: the chosen one, else the first online one, else the first. */
export function pickEnvironment(environments: Environment[], id?: string) {
  return (
    environments.find((environment) => environment.id === id) ??
    environments.find((environment) => environment.online) ??
    environments[0]
  );
}

/** Its worker speaks another protocol than this page, so creating projects may be refused. */
export const isOutdated = ({ protocolVersion }: Pick<Environment, "protocolVersion">) =>
  protocolVersion !== null && protocolVersion !== PROTOCOL_VERSION;

/** "seen 2 hours ago", or "never connected". */
export function lastSeenText({ lastSeenAt }: Pick<Environment, "lastSeenAt">, now: number) {
  return lastSeenAt ? `seen ${agoText(Date.parse(lastSeenAt), now)}` : "never connected";
}

/** The new-project box takes a name or a git URL; this says which, in words, before anything is made. */
export function newProjectHint(value: string, environmentName: string, isClone: boolean) {
  if (!value.trim()) return "Name a new project, or paste a git URL to clone it.";
  return isClone
    ? `Clones this repository on ${environmentName}.`
    : `Creates a project named ${value.trim()} on ${environmentName}.`;
}
