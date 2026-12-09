import assert from "node:assert/strict";
import { test } from "node:test";
import { findWalksMachine, judgeShell, shellWalkRefusal } from "./readonly-shell.js";

test("a read-only shell command is allowed, and a hazard asks", () => {
  const allow = [
    "cd /Users/lukasskellijs && ls -d wt/scratch",
    "ls /etc",
    "cat /etc/hostname | head",
    "git -C /Users/lukasskellijs status",
    "git log -n 5",
    "git diff HEAD",
    "git show HEAD",
    "find /tmp -name '*.md'",
    "pwd && which node",
    "rg pattern src",
    "grep -n lilac README.md",
    "wc -l NOTES.md",
    "stat NOTES.md",
    "du -sh .",
    "ls >/dev/null",
    "ls 2>/dev/null",
    "ls 2>&1",
    "echo $(pwd)",
    "ls 'a && rm -rf /'",
    "FOO=1 ls",
  ];
  for (const command of allow) assert.equal(judgeShell(command), "allow", command);

  const ask = [
    "ls | sh",
    "ls | bash -c 'rm -rf /'",
    "find . -name x -delete",
    "find . -exec rm {} \\;",
    "echo $(rm -rf /)",
    "find . $(echo -delete)",
    "git status $(echo reset)",
    "bash -c ls",
    ">(tee /tmp/out)",
  ];
  for (const command of ask) assert.equal(judgeShell(command), "ask", command);

  // Ordinary project commands stay on the path rule. A write inside the project is not a card by itself.
  assert.equal(findWalksMachine("find /tmp -name '*.md'"), false);
  assert.equal(findWalksMachine("find . -name x"), false);
  assert.equal(findWalksMachine("find ~/code"), false);
  assert.equal(findWalksMachine("find / -path /System -prune -o -name sources.md"), true);
  assert.equal(findWalksMachine("find ~"), true);
  assert.equal(findWalksMachine("find ~/"), true);
  assert.equal(findWalksMachine("find -L /"), true);
  assert.equal(
    shellWalkRefusal(["/bin/zsh", "-c", "find / -name sources.md"]),
    "Refused: find starting at / or ~ walks the whole machine.",
  );
  assert.equal(shellWalkRefusal(["/bin/zsh", "-c", "find /tmp -name '*.md'"]), undefined);
  assert.equal(judgeShell("pytest -q"), "defer");
  assert.equal(judgeShell("ls > NOTES.md"), "defer");
  assert.equal(judgeShell("ls &&"), "defer");
  assert.equal(judgeShell('echo "$HOME"'), "defer");
});
