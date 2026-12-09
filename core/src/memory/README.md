# Memory

Each agent keeps a small memory of its own in `.lilac/memory/<Agent>/`. Only that agent loads it, and a person can read and edit every file (plain Markdown). The folder is per machine: it is in `MACHINE_ENTRIES`, so git never carries it.

| File | Holds | Limit (characters) |
| --- | --- | --- |
| `memory.md` | Still true next week | 8000 |
| `notepad.md` | True today | 4000 |
| `topics/<slug>.md` | Detail too long for memory | 12000 |
| `threads/<id>.md` | What matters inside one thread (only the thread's participants) | 4000 |
| `.history/` | Every replaced version | none |

`store.ts` holds one scope table that drives paths and limits. Lilac does every write, so an agent needs no file access. `mcp.ts` serves three tools on the `lilac` server: `remember` (add a line), `recall` (read) and `rewrite_memory` (replace a file with a shorter one). The agent is the server's `LILAC_AGENT`, never a tool argument, so a call stays in the caller's folder. A save past a limit is refused with the file's text, so the agent prunes first. The `memory` skill (`core/skills/memory/`) teaches when to save.

The first prompt of a session carries memory, notepad and topic titles (`renderPrompt`). Dream (`channel/dream.ts`) tidies memory and notepad together through the same store, and archives the notes of closed threads into its backup. It runs daily, and early (at most every 2 hours) when an idle agent's context is 70% full. A rename moves the folder. An old `<Agent>.md` moves in on first read.

Private means not loaded and not served by the tools. An agent with a terminal can still open another agent's files.

A thread note rides on that thread's session: its first prompt carries it, and a later turn carries it again only when someone else changed it. `Channel.noteSaved` records the agent's own save so it is not echoed back. A closed thread's note waits for the next Dream.
