import { CORE_URL, parseCoreAddress } from "@lilac/core/protocol";

/**
 * Which core the page talks to. First hit wins: the desktop shell's attached core, `?core=` in the page
 * address, the saved choice, the default local core. A value is a port (`4281`) or a loopback address
 * (`ws://127.0.0.1:4281`), because a remote core is reached through a tunnel that ends on this machine.
 */
export function resolveCoreUrl(sources: { shell?: string; search: string; saved?: string | null }): string {
  const raw = [sources.shell, new URLSearchParams(sources.search).get("core"), sources.saved].find(Boolean);
  return (raw && parseCoreAddress(raw)) || CORE_URL;
}
