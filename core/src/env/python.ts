import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

/**
 * One project's Python environment.
 *
 * `pyproject.toml` declares dependencies. `uv.lock` pins them and is committed.
 * uv installs that lock into `.lilac/env`, a cache kept with the project and left out of git.
 * Agent processes inherit it, so `python` is the project's interpreter.
 */

const exec = promisify(execFile);

/** Virtual environment uv created for a project, plus the variables an agent process needs. */
export type PythonEnv = {
  /** `.lilac/env` */
  directory: string;
  /** `PATH`, `VIRTUAL_ENV`, and `UV_PROJECT_ENVIRONMENT`. */
  variables: Record<string, string>;
};

/** Shown when `uv` is not on PATH. lilac does not install system tools. */
export const UV_MISSING = `uv is not installed, so lilac cannot create this project's Python environment.

Install uv, then reopen the project:
  macOS (Homebrew): brew install uv
  macOS and Linux:  curl -LsSf https://astral.sh/uv/install.sh | sh

https://docs.astral.sh/uv/getting-started/installation/`;

/**
 * Default ignore for a project. The environment is rebuilt from the lock.
 * Heavy simulation outputs stay out of git: beside the repo, or under `.lilac/outputs/<sha256>`.
 */
export const ENV_GITIGNORE = `# lilac Python environment. Recreate it with uv from pyproject.toml and uv.lock.
.lilac/env/

# Heavy simulation outputs. Store them beside the repo, or under .lilac/outputs/<sha256>.
*.npy
*.npz
*.h5
*.hdf5
*.pt
*.pth
*.ckpt
*.nc
`;

/** `uv` on PATH. Returns nothing when it is not installed. */
export async function findUv(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, "uv");
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // This directory does not hold an executable `uv`.
    }
  }
  return undefined;
}

/**
 * Create or update `.lilac/env` from `pyproject.toml`.
 * No `pyproject.toml` means the project has not declared a Python environment.
 */
export async function ensurePythonEnv(
  root: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Promise<PythonEnv | undefined> {
  try {
    await access(path.join(root, "pyproject.toml"));
  } catch {
    return undefined;
  }

  const uv = await findUv(baseEnv);
  if (!uv) throw new Error(UV_MISSING);

  const directory = path.join(root, ".lilac", "env");
  await ensureProjectGitignore(root);
  // Lock and install into `.lilac/env`. A `.venv` at the project root would sit in the file tree.
  await runUv(uv, ["sync"], root, directory, baseEnv);
  return { directory, variables: pythonVariables(directory, baseEnv.PATH ?? "") };
}

/**
 * Start `ensurePythonEnv` without waiting: a first install can take minutes, and the project should
 * open meanwhile. `variables` is filled in place when the env is ready, so everything holding it sees
 * the Python. Anything that starts a process awaits `ready` first. It rejects with what went wrong.
 */
export function startPythonEnv(root: string, baseEnv: NodeJS.ProcessEnv = process.env) {
  const variables: Record<string, string> = {};
  const ready = ensurePythonEnv(root, baseEnv).then((env) => {
    Object.assign(variables, env?.variables);
  });
  // The error is reported to whoever awaits `ready`; this keeps an unawaited one from crashing the core.
  ready.catch(() => {});
  return { variables, ready };
}

/** Variables that make `python` and `uv` use this project's virtual environment. */
export function pythonVariables(directory: string, pathEnv = ""): Record<string, string> {
  const bin = path.join(directory, "bin");
  return {
    VIRTUAL_ENV: directory,
    // An `uv add` inside the session installs here, not into a new `.venv`.
    UV_PROJECT_ENVIRONMENT: directory,
    PATH: pathEnv ? `${bin}${path.delimiter}${pathEnv}` : bin,
  };
}

/** Append the environment and heavy-output ignore once. An existing block is left as it is. */
async function ensureProjectGitignore(root: string) {
  const file = path.join(root, ".gitignore");
  const current = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (current.includes(".lilac/env/")) return;
  const next = current.trim() ? `${current.trimEnd()}\n\n${ENV_GITIGNORE}` : ENV_GITIGNORE;
  await writeFile(file, next.endsWith("\n") ? next : `${next}\n`);
}

/** Run uv in the project. `UV_PROJECT_ENVIRONMENT` is the venv path; uv has no project-file setting for it. */
async function runUv(
  uv: string,
  args: string[],
  root: string,
  directory: string,
  baseEnv: NodeJS.ProcessEnv,
) {
  try {
    await exec(uv, args, {
      cwd: root,
      encoding: "utf8",
      env: { ...baseEnv, UV_PROJECT_ENVIRONMENT: directory },
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const stderr = typeof error === "object" && error && "stderr" in error ? String(error.stderr).trim() : "";
    throw new Error(stderr || `uv ${args.join(" ")} failed`);
  }
}
