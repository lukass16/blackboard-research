/**
 * What the desktop shell imports from the remote layer (`@lilac/core/remote`). Node built-ins only, so the
 * packaged app's thin copy of the core can carry these files without `node_modules`.
 */
export * from "./account.js";
export * from "./api.js";
export * from "./login.js";
export * from "./wire.js";
