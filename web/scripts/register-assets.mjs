import { register } from "node:module";

// Node's test runner cannot import a PNG. Vite can. This hook turns that one import into a URL string.
register("./asset-hook.mjs", import.meta.url);
