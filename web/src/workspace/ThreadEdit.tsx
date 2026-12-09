import type { ChannelThread } from "@lilac/core/channel-threads";
import type { RosterMember } from "@lilac/core/protocol";
import { type CSSProperties, useEffect, useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { themeColor } from "../theme-color";

/**
 * Edit thread, in the same modal chrome as Edit agent: rename it and take members out. The opener
 * stays, because it closes the thread. Save sends one `channel/thread/edit` with what changed.
 */
export function ThreadEdit({
  core,
  thread,
  members,
  onClose,
}: {
  core?: Core;
  thread: ChannelThread;
  members: RosterMember[];
  onClose: () => void;
}) {
  const [topic, setTopic] = useState(thread.topic);
  const [removed, setRemoved] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const trimmed = topic.trim();
  const changed = (trimmed !== "" && trimmed !== thread.topic) || removed.length > 0;

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  const save = () => {
    setError(undefined);
    core
      ?.call("channel/thread/edit", {
        from: "user",
        id: thread.id,
        ...(trimmed !== thread.topic ? { topic: trimmed } : {}),
        ...(removed.length > 0 ? { remove: removed } : {}),
      })
      .then(onClose, (reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason)),
      );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a dimmed backdrop; Escape is the keyboard path
    <div
      className="settings-backdrop"
      role="presentation"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="settings-window edit-agent" role="dialog" aria-modal="true" aria-label="Edit thread">
        <header className="edit-bar">
          <h3>Edit thread</h3>
          <button type="button" className="settings-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="settings-body">
          <label className="settings-field stacked">
            <span>Name</span>
            <input
              className="settings-input"
              aria-label="Thread name"
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
            />
          </label>
          <div className="settings-field stacked">
            <span>Members</span>
            <ul className="thread-edit-members">
              {thread.participants.map((name) => {
                const member = members.find((item) => item.name === name);
                const leaving = removed.includes(name);
                const keeps = name === thread.opener;
                return (
                  <li
                    key={name}
                    data-removed={leaving}
                    style={{ "--agent-color": themeColor(member?.color ?? "") } as CSSProperties}
                  >
                    <span className="channel-dot" aria-hidden="true" />
                    <span className="thread-edit-name">{name}</span>
                    {keeps ? <span className="thread-edit-note">opened the thread</span> : null}
                    {keeps ? null : (
                      <button
                        type="button"
                        className="thread-edit-remove"
                        onClick={() =>
                          setRemoved((now) =>
                            leaving ? now.filter((item) => item !== name) : [...now, name],
                          )
                        }
                      >
                        {leaving ? "Undo" : "Remove"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        <footer className="edit-actions">
          {error ? <p className="settings-hint">{error}</p> : null}
          <div className="edit-save">
            <button type="button" className="settings-action" disabled={!changed} onClick={save}>
              Save
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
