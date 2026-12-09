import { CLI_PERMISSION_FLAGS, type CliPermissionFlag } from "../agents/permission-policy.js";

export type { CliPermissionFlag };

/** Default cap for `lilac run` so a stuck agent cannot block CI forever. */
export const DEFAULT_RUN_TIMEOUT_SEC = 1800;

export type ParsedChannelFlags = {
  permissions: CliPermissionFlag;
  /** Seconds; `0` means no timeout. Only used by `lilac run`. */
  timeoutSec?: number;
  /** Files for `lilac run --attach`. Repeated flags stay in order. */
  attach: string[];
};

/** Pull `--permissions`, `--timeout`, and `--attach` out of argv before the subcommand is parsed. */
export function parseChannelFlags(argv: string[]): ParsedChannelFlags {
  const permissions = takeEnum(argv, "--permissions", CLI_PERMISSION_FLAGS) ?? "deny";
  const attach = takeAll(argv, "--attach");
  const timeoutRaw = takeValue(argv, "--timeout");
  if (timeoutRaw === undefined) return { permissions, timeoutSec: undefined, attach };
  const timeoutSec = Number(timeoutRaw);
  if (!Number.isFinite(timeoutSec) || timeoutSec < 0) {
    throw new Error("--timeout must be a non-negative number of seconds (0 disables the cap)");
  }
  return { permissions, timeoutSec, attach };
}

function takeAll(argv: string[], flag: string): string[] {
  const values: string[] = [];
  for (;;) {
    const value = takeValue(argv, flag);
    if (value === undefined) return values;
    values.push(value);
  }
}

/** `--flag value` out of `argv`, which loses both. */
export function takeValue(argv: string[], flag: string) {
  const index = argv.indexOf(flag);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (!value) throw new Error(`${flag} requires a value`);
  argv.splice(index, 2);
  return value;
}

function takeEnum<T extends string>(argv: string[], flag: string, choices: readonly T[]): T | undefined {
  const value = takeValue(argv, flag);
  if (value === undefined) return undefined;
  if (!choices.includes(value as T)) throw new Error(`${flag} must be one of: ${choices.join(", ")}`);
  return value as T;
}
