import type { PermissionLevel } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import type { Core } from "../core";

const LEVELS: { value: PermissionLevel; label: string }[] = [
  { value: "default", label: "Default" },
  { value: "full", label: "Full access" },
];

/**
 * Default still asks for a destructive command or a path outside the project.
 * Full access does not. Enabling it confirms once. Later actions do not.
 */
export function PermissionLevelControl({
  level,
  confirming,
  disabled,
  onChoose,
  onEnable,
  onCancel,
}: {
  level: PermissionLevel;
  confirming: boolean;
  disabled?: boolean;
  /** Default applies immediately. Full access only opens the warning. */
  onChoose: (level: PermissionLevel) => void;
  onEnable: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <div className="settings-field" id="permission-level">
        <span>Permission level</span>
        <div className="segmented">
          {LEVELS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={level === item.value && !confirming ? "active" : ""}
              disabled={disabled}
              onClick={() => onChoose(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {confirming ? (
        <div className="settings-confirm" role="alertdialog" aria-label="Enable full access">
          <p className="settings-note">
            Full access lets agents run any command and change files outside this project, without asking. Ask
            and Plan still cannot edit.
          </p>
          <div className="segmented">
            <button type="button" onClick={onEnable}>
              Enable full access
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p className="settings-note">
          Default asks before a destructive command or a path outside this project.
        </p>
      )}
    </>
  );
}

/** Settings toggle for this project's `[permissions] level`. */
export function PermissionLevelField({ core }: { core?: Core }) {
  const [level, setLevel] = useState<PermissionLevel>("full");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!core) return;
    let live = true;
    void core.call("permissions/read").then((result) => {
      if (live) setLevel(result.level);
    });
    const stop = core.on("permissions/updated", (event) => {
      if (event.agent) return;
      setLevel(event.level);
      setConfirming(false);
    });
    return () => {
      live = false;
      stop();
    };
  }, [core]);

  const apply = (next: PermissionLevel) => {
    const previous = level;
    setLevel(next);
    setConfirming(false);
    void core?.call("permissions/set", { level: next }).catch(() => setLevel(previous));
  };

  return (
    <PermissionLevelControl
      level={level}
      confirming={confirming}
      disabled={!core}
      onChoose={(next) => {
        if (next === "full" && level !== "full") {
          setConfirming(true);
          return;
        }
        if (next === level) {
          setConfirming(false);
          return;
        }
        apply(next);
      }}
      onEnable={() => apply("full")}
      onCancel={() => setConfirming(false)}
    />
  );
}
