import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMANDS } from "./commands.js";
import { DIGEST_GUIDE, GUIDE } from "./guide.js";

const pages = { guide: GUIDE, "guide digest": DIGEST_GUIDE };

for (const [name, page] of Object.entries(pages))
  test(`${name}: names only commands and flags that exist, and is one short page`, () => {
    const lines = page.split("\n");
    assert.ok(lines.length <= 70, `${lines.length} lines`);
    const named = lines.flatMap((line) =>
      [...line.matchAll(/lilac-graph ([a-z]+)/g)].map((match) => ({ verb: match[1], line })),
    );
    if (page === GUIDE)
      assert.deepEqual(
        [...new Set(named.map(({ verb }) => verb))].sort(),
        Object.keys(COMMANDS).sort(),
        "the guide covers every command",
      );
    for (const { verb, line } of named) {
      assert.ok(verb in COMMANDS, `no command ${verb}`);
      for (const [, flag] of line.matchAll(/--([a-z-]+)/g))
        assert.ok(
          flag in COMMANDS[verb].options || flag === "json" || flag === "help",
          `${verb} has no --${flag}`,
        );
    }
    assert.ok(!page.includes("lilac_at_") || /lilac_at_\.\.\./.test(page), "no real token in the guide");
  });
