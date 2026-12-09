/**
 * The site bridge: the part of the desktop bridge (`home/bridge.ts`) a plain browser can offer when the app
 * is served from the Lilac site. The desktop shell mints relay tickets with the machine token; here the
 * site's own routes do it with the signed-in session cookie, so the page never holds a long-lived credential.
 */
import {
  CLOSE,
  type Environment,
  isCloneUrl,
  isCoreStarting,
  type StreamTicket,
} from "@lilac/core/remote-wire";
import type { Bridge } from "../home/bridge";

export type SiteBridge = Required<
  Pick<Bridge, "account" | "close" | "coreError" | "createRemote" | "environments" | "streamUrl">
>;

/** The parts of `window.location` the bridge reads, so tests can pass a plain object. */
export type PageLocation = { origin: string; pathname: string; search: string };

/** `window.location.assign`, injectable for the same reason. */
export type Navigate = (url: string) => void;

/** Remembers, for this tab, that a sign-in redirect was just tried (`sessionStorage`). */
export type Flag = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const SIGN_IN_TRIED = "lilac.signInTried";

/**
 * Hosted mode calls same-origin ticket routes (`/api/app/...`). This site is static and has none, so
 * `/app` stays the local workspace. A dev stack that does have the routes still opts in with `?env=`.
 */
export function isHosted({ search }: PageLocation) {
  return new URLSearchParams(search).has("env");
}

/** The project the page address names (`?env=&project=`), or `undefined` on the home page. */
export function addressedProject({ search }: PageLocation) {
  const query = new URLSearchParams(search);
  const environment = query.get("env");
  const path = query.get("project");
  return environment && path ? { environment, path } : undefined;
}

/**
 * The largest file the page uploads over the relay. The relay drops a frame over 32 MiB, and an upload
 * travels as base64 (4/3 of the file) inside JSON, so 23 MiB leaves room for the rest of the frame.
 */
export const RELAY_ATTACHMENT_BYTES = 23 * 1024 * 1024;

/** The browser tab's title: the open project's folder name, or just the app name on the home page. */
export function pageTitle(location: PageLocation) {
  const folder = addressedProject(location)?.path.split(/[/\\]/).findLast(Boolean);
  return folder ? `${folder} · Blackboard` : "Blackboard";
}

/** The address that opens `path` on an environment, under the same base (`/app/`) as the page. */
export function projectAddress({ pathname }: PageLocation, environment: string, path: string) {
  return `${pathname}?env=${encodeURIComponent(environment)}&project=${encodeURIComponent(path)}`;
}

/** The home page's address. It keeps `?env=` so the page stays hosted on a dev stack, and so the home remembers the environment. */
export function homeAddress({ pathname }: PageLocation, environment?: string) {
  return environment ? `${pathname}?env=${encodeURIComponent(environment)}` : pathname;
}

/** `undefined` outside the hosted site: no bridge at all, and the page talks to its local core as before. */
export function createSiteBridge(
  location: PageLocation,
  fetch: typeof globalThis.fetch,
  navigate: Navigate,
  signInTried: Flag,
): SiteBridge | undefined {
  if (!isHosted(location)) return undefined;

  /**
   * Same-origin call to a site route. A 401 sends the person to sign in and then back to this address, once:
   * a second 401 right after that means sign-in did not take, so say so instead of bouncing forever.
   */
  async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
    const response = await fetch(route, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401) {
      if (signInTried.getItem(SIGN_IN_TRIED)) {
        signInTried.removeItem(SIGN_IN_TRIED);
        throw new Error("Signing in did not work. Reload the page to try again.");
      }
      signInTried.setItem(SIGN_IN_TRIED, "1");
      navigate(`/sign-in?redirect_url=${encodeURIComponent(location.pathname + location.search)}`);
      throw new Error("Signing in…");
    }
    signInTried.removeItem(SIGN_IN_TRIED);
    const text = await response.text();
    const parsed = text ? JSON.parse(text) : undefined;
    if (!response.ok) {
      // A worker on an older protocol cannot create or clone projects; say what to do, not the status.
      if (parsed?.error === "worker_too_old")
        throw new Error(
          "This environment runs an older Blackboard. Run `lilac update` on it, then restart `lilac worker`.",
        );
      throw new Error(parsed?.message ?? `The site answered ${response.status}`);
    }
    return parsed as T;
  }

  // What the person should read while the project cannot be reached. Cleared once a ticket is minted.
  let problem: string | undefined;

  /** What to tell the person when a socket closes with `code`, if it is one that needs them and retrying will not fix. */
  function explainClose(code: number, reason: string) {
    if (code === CLOSE.environmentOffline)
      return "This environment is offline. Start `lilac worker` on it; this page reconnects on its own.";
    if (code === CLOSE.tokenInvalid || code === CLOSE.revoked)
      return "Your session ended. Reload to sign in again.";
    if (code === CLOSE.projectFailed) return `The environment could not open the project. ${reason}`.trim();
    if (code === CLOSE.protocolUnsupported)
      return `This Blackboard build is not supported by the environment. ${reason}`.trim();
  }

  return {
    async account() {
      return { server: location.origin, signedIn: true };
    },

    async coreError() {
      return problem;
    },

    /** Leave the open project for the home page, on the environment it was in. */
    async close() {
      navigate(homeAddress(location, addressedProject(location)?.environment));
    },

    async environments() {
      try {
        return { environments: await call<Environment[]>("GET", "/api/app/environments") };
      } catch (error) {
        return { error: (error as Error).message };
      }
    },

    /** A new project on an environment (a git URL clones, anything else is a name), opened by address. */
    async createRemote(environment, nameOrUrl) {
      const value = nameOrUrl.trim();
      try {
        const { project } = await call<{ project: { path: string } }>(
          "POST",
          `/api/app/environments/${encodeURIComponent(environment)}/projects`,
          isCloneUrl(value) ? { gitUrl: value } : { name: value },
        );
        navigate(projectAddress(location, environment, project.path));
        return {};
      } catch (error) {
        return { error: (error as Error).message };
      }
    },

    /**
     * A fresh one-time relay address for the project named by the page address. Never cached: the ticket
     * is single-use and lives about a minute. There is no local fallback, so every failure throws.
     */
    async streamUrl(lastClose) {
      if (lastClose) {
        // An expired ticket just needs a new one, minted below right away.
        const expired = lastClose.code === CLOSE.ticketInvalid || lastClose.code === CLOSE.timeout;
        const terminal = isCoreStarting(lastClose.code, lastClose.reason)
          ? undefined
          : explainClose(lastClose.code, lastClose.reason);
        problem = expired ? "Reconnecting…" : terminal;
        if (terminal) throw new Error(terminal);
      }
      const addressed = addressedProject(location);
      if (!addressed) {
        problem = "Open a project from an environment: the address needs ?env= and ?project=.";
        throw new Error(problem);
      }
      try {
        const ticket = await call<StreamTicket>("POST", "/api/app/streams", {
          environmentId: addressed.environment,
          project: { path: addressed.path },
        });
        problem = undefined;
        return ticket.url;
      } catch (error) {
        problem = (error as Error).message;
        throw error;
      }
    },
  };
}

let page: { bridge: SiteBridge | undefined } | undefined;

/** The page's one site bridge (shared by `core.ts` and `Root.tsx`, so its error state is too). */
export function pageSiteBridge() {
  page ??= {
    bridge: window.lilac
      ? undefined
      : createSiteBridge(
          window.location,
          (...args) => window.fetch(...args),
          (url) => window.location.assign(url),
          window.sessionStorage,
        ),
  };
  return page.bridge;
}
