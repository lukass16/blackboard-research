import type { PermissionLevel } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

const TIPS: Record<PermissionLevel, string> = {
  default: "Default: agents ask before risky actions",
  full: "Full access: agents run everything without asking",
};

/**
 * Project access level, next to Ask / Plan / Agent.
 * The select writes `[permissions] level` through the same call Settings uses.
 */
export function PermissionLevelSelect({
  level,
  bypass,
  disabled,
  onChoose,
}: {
  level: PermissionLevel;
  /** False when this member's live session is not in the harness bypass. */
  bypass?: boolean;
  disabled?: boolean;
  onChoose: (level: PermissionLevel) => void;
}) {
  return (
    <label className="access-select" data-level={level} title={TIPS[level]}>
      <span className="access-prefix">Permissions:</span>
      <select
        className="status-select"
        aria-label="Permissions"
        value={level}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value === "full" ? "full" : "default";
          if (next !== level) onChoose(next);
        }}
      >
        <option value="default" title={TIPS.default}>
          Default
        </option>
        <option value="full" title={TIPS.full}>
          Full access
        </option>
      </select>
      {bypass === false ? (
        <span className="access-gap" title="This session has not switched to bypass">
          not in bypass
        </span>
      ) : null}
    </label>
  );
}

/**
 * Composer control. `agent` is whose live session the bypass note describes.
 * Full access is confirmed in Settings → General, so `onOpen` takes that choice there. Default applies here.
 */
export function PermissionLevelMark({
  core,
  agent,
  onOpen,
}: {
  core?: Core;
  agent?: string;
  onOpen?: () => void;
}) {
  const [level, setLevel] = useState<PermissionLevel>("full");
  const [bypass, setBypass] = useState<boolean | undefined>();

  useEffect(() => {
    if (!core) return;
    let live = true;
    const pull = () => {
      void core.call("permissions/read", agent ? { agent } : undefined).then((result) => {
        if (!live) return;
        setLevel(result.level);
        setBypass(result.bypass);
      });
    };
    pull();
    // Settings and this control share one project level, so either write refreshes both.
    const stop = core.on("permissions/updated", () => pull());
    return () => {
      live = false;
      stop();
    };
  }, [core, agent]);

  const choose = (next: PermissionLevel) => {
    if (next === "full" && onOpen) return onOpen();
    if (!core) return;
    const previous = level;
    setLevel(next);
    setBypass(undefined);
    void core.call("permissions/set", { level: next }).catch(() => setLevel(previous));
  };

  return <PermissionLevelSelect level={level} bypass={bypass} disabled={!core} onChoose={choose} />;
}
