import {
  attachmentWarning,
  isLongPaste,
  MAX_ATTACHMENT_BYTES,
  pasteLineCount,
} from "@lilac/core/attachments";
import type { ChannelThread } from "@lilac/core/channel-threads";
import {
  codeword,
  type InboundAttachment,
  type PermissionMode,
  type RosterMember,
  type TrackedTask,
} from "@lilac/core/protocol";
import type { ClipboardEvent, CSSProperties, DragEvent, KeyboardEvent, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { CITE_EVENT } from "../artefacts/ArtefactPanel";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { shortcutText, Tooltip } from "../shell/Tooltip";
import { pageSiteBridge, RELAY_ATTACHMENT_BYTES } from "../site/bridge";
import { openingDraft } from "../site/pages-core";
import { themeColor } from "../theme-color";
import { type AddresseeGesture, defaultAddressees, selectAddressee } from "./addressee-selection";
import {
  attachmentLimitError,
  ComposerChips,
  composerDropKind,
  mergePendingFiles,
  type PendingFile,
  type PendingPaste,
  pendingFileKey,
  pendingFilesFromTree,
} from "./attachments-ui";
import { HARNESS_LABEL, mentionQuery, recipientsLabel, taskQuery, threadQuery } from "./channel";
import { AgentDots } from "./chat-rows";
import {
  addressedDraft,
  addresseeTags,
  composerCompact,
  composerPlaceholder,
  mentionNames,
  removeLineMention,
} from "./composer-draft";
import { parseTreeDrag, TREE_DRAG_MIME } from "./file-tree-state";
import { PermissionLevelMark } from "./PermissionLevelMark";
import { PermissionModeSelect } from "./PermissionModeSelect";
import { anchorFromNode, isQuoteShortcut, pasteInbound, quoteFromSelection } from "./quote";
import type { ThreadRow } from "./thread-list";

/**
 * Pill under the channel. The raised box is the draft and the send button.
 * The line under it keeps attach and permission mode on the left, for the agent this draft addresses.
 * Harness and model live on that agent. The addressee chip names them.
 * Addressee chips sit on the right of that line.
 * `@` at the start of a line is who receives the draft, in place of the chips.
 * No mention addresses the selected chips, or the coordinator when none are chosen.
 * A short or narrow pane hides that line. The draft and mode stay as they were.
 */
export function Composer({
  core,
  members,
  tasks = [],
  thread,
  threads = [],
  onAgentsAdded,
  attachFiles,
  demoChips = false,
  demoQuote = false,
  addressees,
  selectionRev = 0,
  onAddressee,
  onOpenAccess,
}: {
  core?: Core;
  members: RosterMember[];
  // Open tasks, offered when the draft has a `$` token. Complete ones are not referenced.
  tasks?: TrackedTask[];
  /** Set inside an open thread. `members` are then its participants, and a send lands in the thread. */
  thread?: ChannelThread;
  /** Threads a `#` offers, open ones first. Absent, `#` offers nothing. */
  threads?: ThreadRow[];
  // The agent list after a one-click add, for the app to refresh from.
  onAgentsAdded: (agents: string[]) => void;
  /** Shared with the graph and the sidebar. Absent, the composer keeps its own. */
  addressees?: string[];
  /** Bumps when a click changes the selection, so mentions that click dropped leave the draft. */
  selectionRev?: number;
  onAddressee?: (gesture: AddresseeGesture) => void;
  /** Opens Settings on the permission level. */
  onOpenAccess?: () => void;
  /** The chat column's drop handler calls this with the files the user dropped. */
  attachFiles?: RefObject<((files: File[]) => void) | null>;
  /** Dev preview only (`?preview=1&chips=1`). Seeds chips so the layout can be reviewed. */
  demoChips?: boolean;
  /** Dev preview only (`?preview=1&quote=1`). Seeds one selection chip, open. */
  demoQuote?: boolean;
}) {
  // No roster yet: there is nobody to message, so offer to add an agent.
  const noAgent = members.length === 0;
  const [addError, setAddError] = useState<string>();
  const [sendError, setSendError] = useState<string>();
  // The public chat opens with the A-Lab link already in the box. Enter plays the recording.
  const [command, setCommand] = useState(() =>
    typeof window === "undefined"
      ? ""
      : openingDraft(window.location.hostname, Boolean(window.lilac), pageSiteBridge() !== undefined),
  );
  const [caret, setCaret] = useState(0);
  const [highlight, setHighlight] = useState(0);
  // The mention token the menu was dismissed for, so Escape sticks until the query changes.
  const [hidden, setHidden] = useState<string>();
  const [permissionMode, setPermissionMode] = useState<PermissionMode>();
  const [files, setFiles] = useState<PendingFile[]>(() => (demoChips ? demoFiles() : []));
  const [pastes, setPastes] = useState<PendingPaste[]>(() => {
    const seeded = demoChips ? demoPastes() : [];
    if (demoQuote) seeded.push(demoQuotePaste());
    return seeded;
  });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  // Pane size. Compact hides the controls row. The draft and the selects stay mounted.
  const [compact, setCompact] = useState(false);
  // Uncontrolled selection, used when the graph is not on this page (tests, the empty preview).
  const [localAddressees, setLocalAddressees] = useState(() => defaultAddressees(members));
  const skipMentions = useRef(false);
  const seenRev = useRef(selectionRev);

  const pending = mentionQuery(command, caret);
  const matches = pending
    ? members.filter((member) => member.name.toLowerCase().startsWith(pending.query.toLowerCase()))
    : [];
  // `$` completes task codes anywhere in a line. A line-start `@` takes the menu first.
  const taskPending = pending ? undefined : taskQuery(command, caret);
  const taskMatches = taskPending
    ? tasks.filter((task) => task.code.startsWith(taskPending.query.toLowerCase()))
    : [];
  // `#` completes a thread id the same way, open threads first.
  const threadPending = pending || taskPending ? undefined : threadQuery(command, caret);
  const threadMatches = threadPending
    ? threads.filter(
        (item) =>
          item.id.toLowerCase().startsWith(threadPending.query.toLowerCase()) ||
          item.topic.toLowerCase().includes(threadPending.query.toLowerCase()),
      )
    : [];
  const token = pending
    ? `${pending.start}:${pending.query}`
    : taskPending
      ? `$${taskPending.start}:${taskPending.query}`
      : threadPending
        ? `#${threadPending.start}:${threadPending.query}`
        : undefined;
  const optionCount = pending ? matches.length : taskPending ? taskMatches.length : threadMatches.length;
  const open = token !== undefined && token !== hidden && optionCount > 0;
  // A new @token starts at the first match. Adjusted during render so the menu does not lag a keystroke.
  const [highlightToken, setHighlightToken] = useState(token);
  const tokenChanged = token !== highlightToken;
  if (tokenChanged) {
    setHighlightToken(token);
    setHighlight(0);
  }
  const shownHighlight = tokenChanged ? 0 : highlight;
  const active = optionCount === 0 ? 0 : shownHighlight % optionCount;

  // biome-ignore lint/correctness/useExhaustiveDependencies: text drives height
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [command]);

  // The chat column is the pane. Its content box matches the container query.
  useEffect(() => {
    const pane = inputRef.current?.closest(".chat-column");
    if (!(pane instanceof Element)) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box) return;
      setCompact(composerCompact(box.width, box.height));
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  const rosterOrder = members.map((member) => member.name);
  const leadName = members.find((member) => member.coordinator)?.name ?? members[0]?.name ?? "";
  const selectedNames = addressees ?? localAddressees.names;

  // A graph or roster click owns the selection. Drop @mentions it deselected.
  useEffect(() => {
    if (selectionRev === seenRev.current) return;
    seenRev.current = selectionRev;
    const extra = mentionNames(command, members).filter((name) => !selectedNames.includes(name));
    if (extra.length === 0) return;
    skipMentions.current = true;
    let next = command;
    for (const name of extra) next = removeLineMention(next, name);
    setCommand(next);
  }, [selectionRev, command, members, selectedNames]);

  // A line-start @ replaces every chip. Chips apply only when the draft has no typed mention.
  useEffect(() => {
    if (skipMentions.current) {
      skipMentions.current = false;
      return;
    }
    const mentioned = mentionNames(command, members);
    if (mentioned.length === 0) return;
    if (onAddressee) onAddressee({ kind: "mentions", names: mentioned });
    else {
      const order = members.map((member) => member.name);
      const lead = members.find((member) => member.coordinator)?.name ?? order[0] ?? "";
      setLocalAddressees((current) =>
        selectAddressee(current, { kind: "mentions", names: mentioned }, order, lead),
      );
    }
  }, [command, members, onAddressee]);

  const syncCaret = () => {
    const input = inputRef.current;
    if (input) setCaret(input.selectionStart ?? 0);
  };

  // Citing a claim in the file reader puts that passage on the next line.
  useEffect(() => {
    const onCite = (event: Event) => {
      const text = (event as CustomEvent<string>).detail;
      if (typeof text !== "string" || !text.trim()) return;
      setCommand((current) => (current.trim() ? `${current.trim()}\n${text.trim()}` : text.trim()));
      inputRef.current?.focus();
    };
    window.addEventListener(CITE_EVENT, onCite);
    return () => window.removeEventListener(CITE_EVENT, onCite);
  }, []);

  // Ctrl+L / Cmd+L. Capture runs before the focused pane, and preventDefault keeps the address bar.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!isQuoteShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const selection = window.getSelection();
      const field = document.activeElement;
      const inComposerField =
        field instanceof HTMLTextAreaElement &&
        field.closest(".composer") !== null &&
        field.selectionStart !== field.selectionEnd;
      const quote = quoteFromSelection(
        selection?.toString() ?? "",
        anchorFromNode(selection?.anchorNode ?? null),
        inComposerField,
      );
      if (quote) {
        setPastes((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            text: quote.text,
            lines: pasteLineCount(quote.text),
            source: quote.source,
          },
        ]);
        selection?.removeAllRanges();
      }
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // A drag from the project tree. The box stays quietly marked until the pointer is over it.
  const [treeDrag, setTreeDrag] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const dropDepth = useRef(0);
  useEffect(() => {
    const onOver = (event: globalThis.DragEvent) => {
      const tree = composerDropKind(event.dataTransfer?.types) === "tree";
      setTreeDrag((current) => (current === tree ? current : tree));
    };
    const clear = () => setTreeDrag(false);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  }, []);

  // Writes the agent into lilac.toml through the core. It names a provider, never a key.
  const addAgent = async () => {
    setAddError(undefined);
    try {
      onAgentsAdded((await core?.call("agents/add", { agent: "opencode" })) ?? []);
    } catch (error) {
      setAddError(error instanceof Error ? error.message : String(error));
    }
  };

  // Replace the @token at the caret with a finished mention, then a space so the menu closes.
  const choose = (member: RosterMember) => {
    if (!pending) return;
    const next = `${command.slice(0, pending.start)}@${member.name} ${command.slice(caret)}`;
    const place = pending.start + member.name.length + 2;
    setCommand(next);
    setCaret(place);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      input?.focus();
      input?.setSelectionRange(place, place);
    });
  };

  // Same for a task: finish the `$code` at the caret and close the menu.
  const chooseTask = (task: TrackedTask) => {
    if (!taskPending) return;
    const next = `${command.slice(0, taskPending.start)}$${codeword(task.code)} ${command.slice(caret)}`;
    const place = taskPending.start + task.code.length + 2;
    setCommand(next);
    setCaret(place);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      input?.focus();
      input?.setSelectionRange(place, place);
    });
  };

  // Same for a thread: finish the `#id` at the caret and close the menu.
  const chooseThread = (item: ThreadRow) => {
    if (!threadPending) return;
    const next = `${command.slice(0, threadPending.start)}#${item.id} ${command.slice(caret)}`;
    const place = threadPending.start + item.id.length + 2;
    setCommand(next);
    setCaret(place);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      input?.focus();
      input?.setSelectionRange(place, place);
    });
  };

  // Drop, picker, and a paste of files all land here. A path stays a path; the browser uploads bytes.
  const addIncoming = (list: File[]) => {
    const next: PendingFile[] = [];
    // On the hosted site every upload leaves in one relay frame, so the limit covers them together.
    const hosted = !!pageSiteBridge();
    const limit = hosted ? RELAY_ATTACHMENT_BYTES : MAX_ATTACHMENT_BYTES;
    const waiting = new Set(files.map(pendingFileKey));
    let uploaded = files.reduce((sum, file) => sum + (file.blob ? (file.bytes ?? 0) : 0), 0);
    for (const file of list) {
      const source = window.lilac?.pathForFile?.(file) || undefined;
      const pending: PendingFile = {
        id: `${file.name}:${file.size}:${file.lastModified}:${next.length}:${files.length}`,
        name: file.name || "file",
        bytes: file.size,
        source,
        blob: source ? undefined : file,
        warning: attachmentWarning(file.size),
      };
      // A repeat of a waiting file is dropped by the merge, so it adds no bytes.
      if (waiting.has(pendingFileKey(pending))) continue;
      const error = attachmentLimitError(pending.name, file.size, uploaded, limit, hosted);
      if (error) {
        setSendError(error);
        continue;
      }
      waiting.add(pendingFileKey(pending));
      if (pending.blob) uploaded += file.size;
      next.push(pending);
    }
    if (next.length > 0) setFiles((current) => mergePendingFiles(current, next));
  };
  if (attachFiles) attachFiles.current = addIncoming;

  const ready = command.trim().length > 0 || files.length > 0 || pastes.length > 0;

  const send = () => {
    const text = command.trim();
    if (!core || !ready) return;
    setSendError(undefined);
    const lead = members.find((member) => member.coordinator)?.name ?? members[0]?.name;
    // Chips pick the channel's recipients. A thread line with no `@` already goes to every participant.
    const addressed = thread ? text : addressedDraft(text, addressees ?? localAddressees.names, lead);
    const snapshot = { files, pastes, text: addressed, draft: command };
    // The pill clears as the line is sent. The channel shows it, and the agent's thinking bubble, while the reply is still coming.
    setCommand("");
    setCaret(0);
    setFiles([]);
    setPastes([]);
    // A typed @ is the address list. Chips are prefixed only when the draft has none.
    void (async () => {
      try {
        const attachments = await inboundAttachments(snapshot.files, snapshot.pastes);
        await core.call("channel/send", {
          text: snapshot.text,
          ...(thread ? { thread: thread.id } : {}),
          attachments: attachments.length > 0 ? attachments : undefined,
        });
      } catch (error) {
        setSendError(error instanceof Error ? error.message : String(error));
        // A failed send puts the draft back when the pill is still empty.
        setCommand((current) => (current.trim() ? current : snapshot.draft));
        setFiles((current) => (current.length > 0 ? current : snapshot.files));
        setPastes((current) => (current.length > 0 ? current : snapshot.pastes));
      }
    })();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = [...(event.clipboardData?.files ?? [])];
    if (pastedFiles.length > 0) {
      event.preventDefault();
      addIncoming(pastedFiles);
      return;
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!isLongPaste(text)) return;
    event.preventDefault();
    // Fresh id so removing one paste does not drop another of the same length.
    setPastes((current) => [...current, { id: crypto.randomUUID(), text, lines: pasteLineCount(text) }]);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (open) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlight((index) => (index + 1) % optionCount);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlight((index) => (index - 1 + optionCount) % optionCount);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setHidden(token);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const member = matches[active];
        const task = taskMatches[active];
        const referenced = threadMatches[active];
        if (pending && member) choose(member);
        else if (taskPending && task) chooseTask(task);
        else if (threadPending && referenced) chooseThread(referenced);
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  // In a thread, a typed `@` narrows the recipients. Without one, everyone in it hears the line.
  const threadRecipients = thread ? mentionNames(command, members) : [];
  // The mode control follows the first selected agent.
  const modeAgent = selectedNames[0];
  // One agent hears every line, so there is nobody to pick and no chip to show.
  const solo = !thread && members.length === 1 ? members[0].name : undefined;
  const tags = solo ? [] : addresseeTags(selectedNames, members);
  // Same names the send will route. The chip row and each `to @` label have to agree.
  const recipientNames = tags.flatMap((tag) => (tag.kind === "member" ? [tag.name] : tag.names));
  const recipients = recipientNames.length > 0 ? recipientsLabel(recipientNames) : undefined;
  // No roster keeps the add buttons. Compact only hides the row once someone can be addressed.
  const hideControls = compact && !noAgent;
  // Full placeholder names the shortcut. Compact keeps the short line and puts the same hint on hover.
  const quoteHint = `${shortcutText("mod+L")} adds selection`;

  // The chip × deselects. A mention of that name leaves the draft in the same step.
  const dropMention = (name?: string) => {
    const next = removeLineMention(command, name);
    const kept = removeLineMention(command.slice(0, caret), name);
    if (next !== command) skipMentions.current = true;
    setCommand(next);
    setCaret(Math.min(kept.length, next.length));
    const gesture: AddresseeGesture = name === undefined ? { kind: "remove" } : { kind: "remove", name };
    if (onAddressee) onAddressee(gesture);
    else setLocalAddressees((current) => selectAddressee(current, gesture, rosterOrder, leadName));
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const onComposerDragEnter = (event: DragEvent) => {
    // Finder drops keep the chat column's overlay. This border is for a tree drag.
    if (composerDropKind(event.dataTransfer.types) !== "tree") return;
    dropDepth.current += 1;
    setDropOver(true);
  };
  const onComposerDragOver = (event: DragEvent) => {
    // Only a tree drag is claimed here. A Finder drop keeps bubbling to the chat column.
    if (composerDropKind(event.dataTransfer.types) !== "tree") return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
  };
  const onComposerDragLeave = () => {
    dropDepth.current = Math.max(0, dropDepth.current - 1);
    if (dropDepth.current === 0) setDropOver(false);
  };
  const onComposerDrop = (event: DragEvent) => {
    dropDepth.current = 0;
    setDropOver(false);
    const raw = event.dataTransfer.getData(TREE_DRAG_MIME);
    if (!raw) return;
    event.preventDefault();
    event.stopPropagation();
    setTreeDrag(false);
    const incoming = pendingFilesFromTree(parseTreeDrag(raw));
    if (incoming.length > 0) setFiles((current) => mergePendingFiles(current, incoming));
  };

  return (
    <div
      className="composer"
      data-mode={permissionMode}
      data-empty={noAgent ? "" : undefined}
      data-compact={hideControls ? "" : undefined}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: tree rows drop onto the draft */}
      <div
        className={["composer-box", treeDrag ? "is-drop" : "", dropOver ? "is-drop-over" : ""]
          .filter(Boolean)
          .join(" ")}
        onDragEnter={onComposerDragEnter}
        onDragOver={onComposerDragOver}
        onDragLeave={onComposerDragLeave}
        onDrop={onComposerDrop}
      >
        {open && threadPending ? (
          <div className="mention-menu" id="mention-menu" role="listbox" aria-label="Reference a thread">
            {threadMatches.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={index === active}
                className={index === active ? "mention-option active" : "mention-option"}
                onMouseDown={(event) => {
                  event.preventDefault();
                  chooseThread(item);
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                <AgentDots agents={item.participants} />
                <span className="mention-name">#{item.id}</span>
                <span className="mention-role">{item.topic}</span>
                <span className="mention-harness">{item.status === "done" ? "done" : "open"}</span>
              </button>
            ))}
          </div>
        ) : null}
        {open && taskPending ? (
          <div className="mention-menu" id="mention-menu" role="listbox" aria-label="Reference a task">
            {taskMatches.map((task, index) => (
              <button
                key={task.code}
                type="button"
                role="option"
                aria-selected={index === active}
                className={index === active ? "mention-option active" : "mention-option"}
                onMouseDown={(event) => {
                  event.preventDefault();
                  chooseTask(task);
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                <span className="mention-name">${codeword(task.code)}</span>
                <span className="mention-role">{task.text}</span>
                <span className="mention-harness">{task.kind}</span>
              </button>
            ))}
          </div>
        ) : null}
        {open && pending ? (
          <div className="mention-menu" id="mention-menu" role="listbox" aria-label="Mention a member">
            {matches.map((member, index) => (
              <button
                key={member.name}
                type="button"
                id={`mention-${member.name}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? "mention-option active" : "mention-option"}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(member);
                }}
                onMouseEnter={() => setHighlight(index)}
              >
                <span className="mention-swatch" style={{ background: themeColor(member.color) }} />
                <span
                  className="mention-name"
                  style={{ "--agent-color": themeColor(member.color) } as CSSProperties}
                >
                  {member.name}
                </span>
                <span className="mention-role">{member.role}</span>
                <span className="mention-harness">{HARNESS_LABEL[member.harness]}</span>
              </button>
            ))}
          </div>
        ) : null}
        <ComposerChips
          files={files}
          pastes={pastes}
          onRemoveFile={(id) => setFiles((current) => current.filter((file) => file.id !== id))}
          onRemovePaste={(id) => setPastes((current) => current.filter((paste) => paste.id !== id))}
          openPasteId={demoQuote ? "demo-quote" : undefined}
          members={members}
        />
        <textarea
          ref={inputRef}
          rows={1}
          value={command}
          onChange={(event) => {
            setCommand(event.target.value);
            setCaret(event.target.selectionStart ?? 0);
          }}
          onKeyDown={onKeyDown}
          onKeyUp={syncCaret}
          onClick={syncCaret}
          onSelect={syncCaret}
          onPaste={onPaste}
          placeholder={
            thread
              ? hideControls
                ? "Steer this thread"
                : "Steer this thread (@ to mention)"
              : solo
                ? hideControls
                  ? `Message ${solo}`
                  : `Message ${solo} · ${quoteHint}`
                : composerPlaceholder(noAgent, hideControls, quoteHint)
          }
          title={hideControls && !noAgent ? quoteHint : undefined}
          aria-label="Message"
          disabled={noAgent}
        />
        <button
          type="button"
          className="send"
          aria-label="Send"
          data-shortcut="Enter"
          disabled={!core || noAgent || !ready}
          onClick={send}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <path
              d="M7 12V2M2.5 6.5 7 2l4.5 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {sendError || (noAgent && addError) ? (
        <div className="composer-error">{sendError ?? addError}</div>
      ) : null}
      <div className="composer-status">
        <div className="composer-controls">
          <Tooltip label="Attach files" place="start" side="above">
            <button
              type="button"
              className="status-btn status-icon"
              aria-label="Attach files"
              disabled={noAgent}
              onClick={() => pickerRef.current?.click()}
            >
              <Icon name="attach" size={16} />
            </button>
          </Tooltip>
          <input
            ref={pickerRef}
            type="file"
            multiple
            hidden
            aria-label="Choose files"
            onChange={(event) => {
              const chosen = event.target.files;
              if (chosen && chosen.length > 0) addIncoming([...chosen]);
              event.target.value = "";
            }}
          />
          <PermissionModeSelect core={core} agent={modeAgent} onMode={setPermissionMode} />
          <PermissionLevelMark core={core} agent={modeAgent} onOpen={onOpenAccess} />
          {noAgent ? (
            <button type="button" className="composer-goto-chat" disabled={!core} onClick={() => addAgent()}>
              Add Blackboard
            </button>
          ) : null}
        </div>
        <div className="composer-addressees">
          {thread ? (
            <span className="composer-to" title={recipientsLabel(threadRecipients)}>
              {threadRecipients.length === members.length || threadRecipients.length === 0
                ? "to everyone in the thread"
                : `to ${threadRecipients.map((name) => `@${name}`).join(", ")}`}
            </span>
          ) : tags.length > 0 ? (
            <div className="composer-addressee-list" title={recipients}>
              {tags.map((tag) =>
                tag.kind === "multi" ? (
                  <AddresseeChip
                    key="multi"
                    className="composer-to is-multi"
                    label={`Multi-agent · ${tag.count}`}
                    tip={tag.names.join(", ")}
                    onRemove={() => dropMention()}
                    removeLabel={`Remove mentions: ${tag.names.join(", ")}`}
                  />
                ) : (
                  <AddresseeChip
                    key={tag.name}
                    className={tag.lead ? "composer-to is-lead" : "composer-to"}
                    color={tag.color}
                    label={`to ${tag.name}`}
                    tip={[
                      tag.removable ? `@${tag.name}` : `Messages go to ${tag.name}`,
                      addressedTitle(members.find((member) => member.name === tag.name)),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    lead={tag.lead}
                    onRemove={tag.removable ? () => dropMention(tag.name) : undefined}
                    removeLabel={`Remove @${tag.name}`}
                  />
                ),
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Harness and model of the agent this draft will reach. Shown on the addressee tag. */
function addressedTitle(member: RosterMember | undefined) {
  if (!member) return;
  const harness = HARNESS_LABEL[member.harness];
  return member.model ? `${harness} · ${member.model}` : harness;
}

/** One addressee chip. The × drops that `@mention` from the draft. The default lead chip has no ×. */
function AddresseeChip({
  className,
  color,
  label,
  tip,
  lead,
  onRemove,
  removeLabel,
}: {
  className: string;
  color?: string;
  label: string;
  tip: string;
  lead?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  return (
    <Tooltip label={tip} place="end" side="above" wrap>
      <span
        className={className}
        style={color ? ({ "--agent-color": themeColor(color) } as CSSProperties) : undefined}
      >
        {label}
        {lead ? <span className="lead-badge">lead</span> : null}
        {onRemove ? (
          <button type="button" className="composer-to-remove" aria-label={removeLabel} onClick={onRemove}>
            ×
          </button>
        ) : null}
      </span>
    </Tooltip>
  );
}

/** Electron keeps the path. A browser upload sends the bytes. A quote is a paste that names its source. */
export async function inboundAttachments(
  files: PendingFile[],
  pastes: PendingPaste[],
): Promise<InboundAttachment[]> {
  const attachments: InboundAttachment[] = [];
  for (const file of files) {
    if (file.source) attachments.push({ kind: "path", path: file.source });
    else if (file.blob)
      attachments.push({ kind: "bytes", name: file.name, base64: await fileBase64(file.blob) });
  }
  for (const paste of pastes) attachments.push(pasteInbound(paste.text, paste.source));
  return attachments;
}

function demoFiles(): PendingFile[] {
  return [
    { id: "demo-plot", name: "plot.png", bytes: 4096, source: "/home/me/figures/plot.png" },
    {
      id: "demo-pdf",
      name: "report.pdf",
      bytes: 9 * 1024 * 1024,
      source: "/home/me/papers/report.pdf",
      warning: "Large file (9MB). The agent may only see part of it.",
    },
  ];
}

function demoPastes(): PendingPaste[] {
  const line = "The envelope stays smooth when the step is under two over gamma.\n";
  return [{ id: "demo-paste", text: `${line.repeat(1239)}end`, lines: 1240 }];
}

function demoQuotePaste(): PendingPaste {
  const text = "The envelope stays smooth when the step is under two over gamma.";
  return { id: "demo-quote", text, lines: 1, source: "Theory" };
}

async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}
