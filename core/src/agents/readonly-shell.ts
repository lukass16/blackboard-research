/**
 * Whether a shell command only reads.
 * Default asks for anything this cannot prove: unknown syntax, a write, or a command we do not know.
 * Paths in the text do not matter. `ls` outside the project is still a read.
 */

const READONLY = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "pwd",
  "wc",
  "stat",
  "du",
  "which",
  "whereis",
  "type",
  "file",
  "echo",
  "printf",
  "dirname",
  "basename",
  "realpath",
  "readlink",
  "whoami",
  "id",
  "date",
  "uname",
  "printenv",
  "true",
  "false",
  "test",
  "[",
  "cd",
  "grep",
  "egrep",
  "fgrep",
  "rg",
]);

// `show` is a read, same as status, log, and diff. Anything else can change the repo.
const GIT_READ = new Set(["status", "log", "diff", "show"]);

// find can delete or run a command. Those flags are never a read, even next to a harmless name.
const FIND_DENY = /^(?:-delete|-exec|-execdir|-ok|-okdir|-fls|-fprint|-fprint0|-fprintf)$/;

// A pipe into one of these runs whatever the previous stage printed.
const SHELLS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "csh",
  "tcsh",
  "eval",
  "exec",
  "source",
  ".",
]);

/** What Default should do with a shell command before it looks at paths. */
export type ShellVerdict = "allow" | "ask" | "defer";

type Stage = {
  argv: string[];
  writes: boolean;
  /** A substitution's output can smuggle a flag into find or git. */
  substituted: boolean;
  commandFromSub: boolean;
};

/**
 * `allow` is a proven read, including outside the project.
 * `ask` is a parsed hazard (a shell, find -delete/-exec, or a substitution that is not itself a read).
 * `defer` keeps the old rule: ordinary commands inside the project, and a card when a path leaves it.
 */
export function judgeShell(input: string): ShellVerdict {
  const script = parseScript(input);
  if (!script) return /\$\(|`|>\(/.test(input) ? "ask" : "defer";
  if (script.length === 0) return "defer";
  if (script.every((pipeline) => pipeline.every(stageIsReadOnly))) return "allow";
  if (script.some((pipeline) => pipeline.some(stageIsUnsafe))) return "ask";
  return "defer";
}

/** True only when every stage is a known read. */
export function isReadOnlyShell(input: string): boolean {
  return judgeShell(input) === "allow";
}

/**
 * `find` starting at `/` or `~` reads the whole machine (Photos, the tool timeout).
 * A path under one of those, such as `/tmp` or `~/code`, is not this.
 */
export function findWalksMachine(input: string): boolean {
  const script = parseScript(input);
  if (!script) return looseFindWalk(input);
  return script.some((pipeline) =>
    pipeline.some(
      (stage) => commandName(stage.argv[0] ?? "") === "find" && findStartsAtMachine(stage.argv.slice(1)),
    ),
  );
}

/** The shell script inside `$SHELL -c`, when this argv is an agent shell. Undefined when it is not. */
export function shellWalkRefusal(argv: readonly string[]): string | undefined {
  let script: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "-c" || flag === "-lc") script = argv[index + 1];
  }
  if (script && findWalksMachine(script)) return "Refused: find starting at / or ~ walks the whole machine.";
}

const MACHINE_ROOT = new Set(["/", "//", "/.", "~", "~/"]);

function findStartsAtMachine(args: string[]): boolean {
  let index = 0;
  let sawPath = false;
  while (index < args.length) {
    const arg = args[index] ?? "";
    if (!sawPath && (arg === "-H" || arg === "-L" || arg === "-P")) {
      index += 1;
      continue;
    }
    if (!sawPath && arg === "-D") {
      index += 2;
      continue;
    }
    if (!sawPath && (arg.startsWith("-O") || arg.startsWith("-D"))) {
      index += 1;
      continue;
    }
    // The expression begins. Paths before it are the start points. `.` is the cwd, not the machine.
    if (arg.startsWith("-")) return false;
    sawPath = true;
    if (MACHINE_ROOT.has(arg)) return true;
    index += 1;
  }
  return false;
}

/** A command the parser could not split. The same start paths still count. */
function looseFindWalk(input: string): boolean {
  return /(?:^|&&|\|\||;|\|)\s*(?:[\w./-]*\/)?find\s+(?:-[HLP]\s+|-D\s+\S+\s+|-O\d*\s+)*(\/|\/\/|~\/?|\$\{?HOME\}?)(?=\s|$)/.test(
    input,
  );
}

function stageIsUnsafe(stage: Stage): boolean {
  const bin = commandName(stage.argv[0] ?? "");
  if (SHELLS.has(bin)) return true;
  // A substitution can expand into -delete or a write subcommand. Those two do not get the benefit of the doubt.
  if ((bin === "find" || bin === "git") && stage.substituted) return true;
  return bin === "find" && stage.argv.some((arg) => FIND_DENY.test(arg));
}

function stageIsReadOnly(stage: Stage): boolean {
  if (stage.writes || stage.commandFromSub || stage.argv.length === 0) return false;
  const bin = commandName(stage.argv[0] ?? "");
  if (bin === "git") return !stage.substituted && gitReadOnly(stage.argv.slice(1));
  if (bin === "find")
    return !stage.substituted && stage.argv.every((arg, index) => index === 0 || !FIND_DENY.test(arg));
  return READONLY.has(bin);
}

function commandName(command: string) {
  const slash = Math.max(command.lastIndexOf("/"), command.lastIndexOf("\\"));
  return slash >= 0 ? command.slice(slash + 1) : command;
}

function gitReadOnly(args: string[]): boolean {
  let index = 0;
  while (index < args.length) {
    const arg = args[index] ?? "";
    if (arg === "--no-pager" || arg === "--no-optional-locks") {
      index += 1;
      continue;
    }
    if (arg === "-C" || arg === "--git-dir" || arg === "--work-tree") {
      if (index + 1 >= args.length) return false;
      index += 2;
      continue;
    }
    if (arg.startsWith("--git-dir=") || arg.startsWith("--work-tree=")) {
      index += 1;
      continue;
    }
    // `-c` can point an alias at a write. Unknown globals can too.
    if (arg === "-c" || arg.startsWith("-c") || arg.startsWith("--config-env") || arg.startsWith("-"))
      return false;
    if (args.slice(index).some((item) => item === "--output" || item.startsWith("--output="))) return false;
    return GIT_READ.has(arg);
  }
  return false;
}

type Word = { text: string; sub: boolean; assignment: boolean };

/**
 * Split a command the way a shell would, enough to see each program and each write.
 * Undefined means the text was ambiguous (an open quote, a parameter, a trailing operator).
 */
function parseScript(input: string): Stage[][] | undefined {
  const src = input.replace(/\r\n/g, "\n");
  let i = 0;
  const pipelines: Stage[][] = [];
  let pipeline: Stage[] = [];
  let stage = blank();
  // `&&` and `|` need another command. A trailing one is not a finished read.
  let dangling = false;

  const endStage = () => {
    pipeline.push(stage);
    stage = blank();
  };
  const endPipeline = () => {
    if (stage.argv.length > 0 || stage.writes || stage.substituted) pipeline.push(stage);
    stage = blank();
    if (pipeline.length > 0) pipelines.push(pipeline);
    pipeline = [];
  };

  const skipSpace = () => {
    while (src[i] === " " || src[i] === "\t" || (src[i] === "\\" && src[i + 1] === "\n")) {
      i += src[i] === "\\" ? 2 : 1;
    }
  };

  const readBalanced = (close: string): string | undefined => {
    const start = i;
    let depth = 1;
    while (i < src.length && depth > 0) {
      const ch = src[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "'") {
        const end = src.indexOf("'", i + 1);
        if (end < 0) return undefined;
        i = end + 1;
        continue;
      }
      if (ch === '"') {
        i += 1;
        while (i < src.length && src[i] !== '"') {
          i += src[i] === "\\" ? 2 : 1;
        }
        if (i >= src.length) return undefined;
        i += 1;
        continue;
      }
      if (src.startsWith("$(", i)) {
        depth += 1;
        i += 2;
        continue;
      }
      if (ch === "(") {
        depth += 1;
        i += 1;
        continue;
      }
      if (ch === close) {
        depth -= 1;
        i += 1;
        if (depth === 0) return src.slice(start, i - 1);
        continue;
      }
      i += 1;
    }
    return undefined;
  };

  const readDouble = (): { text: string; sub: boolean } | undefined => {
    let text = "";
    let sub = false;
    while (i < src.length && src[i] !== '"') {
      if (src[i] === "\\") {
        if (i + 1 >= src.length) return undefined;
        text += src[i + 1] === "\n" ? "" : src[i + 1];
        i += 2;
        continue;
      }
      if (src[i] === "`") {
        i += 1;
        const end = src.indexOf("`", i);
        if (end < 0 || !isReadOnlyShell(src.slice(i, end))) return undefined;
        i = end + 1;
        text += "sub";
        sub = true;
        continue;
      }
      if (src.startsWith("$(", i)) {
        i += 2;
        const inner = readBalanced(")");
        if (inner === undefined || !isReadOnlyShell(inner)) return undefined;
        text += "sub";
        sub = true;
        continue;
      }
      // `$HOME` and `${x}` can expand into flags. A quoted dollar is still an expansion.
      if (src[i] === "$") return undefined;
      text += src[i];
      i += 1;
    }
    if (src[i] !== '"') return undefined;
    i += 1;
    return { text, sub };
  };

  const parseWord = (): Word | undefined => {
    if (i >= src.length) return undefined;
    // `>(...)` feeds a program that can write. Never a read.
    if (src.startsWith(">(", i)) return undefined;
    if (src.startsWith("<(", i)) {
      i += 2;
      const inner = readBalanced(")");
      if (inner === undefined || !isReadOnlyShell(inner)) return undefined;
      return { text: "sub", sub: true, assignment: false };
    }
    const start = i;
    let text = "";
    let sub = false;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        if (i + 1 >= src.length) return undefined;
        if (src[i + 1] === "\n") {
          i += 2;
          continue;
        }
        text += src[i + 1];
        i += 2;
        continue;
      }
      if (ch === "'") {
        const end = src.indexOf("'", i + 1);
        if (end < 0) return undefined;
        text += src.slice(i + 1, end);
        i = end + 1;
        continue;
      }
      if (ch === '"') {
        i += 1;
        const quoted = readDouble();
        if (!quoted) return undefined;
        text += quoted.text;
        sub = sub || quoted.sub;
        continue;
      }
      if (ch === "`") {
        i += 1;
        const end = src.indexOf("`", i);
        if (end < 0 || !isReadOnlyShell(src.slice(i, end))) return undefined;
        i = end + 1;
        text += "sub";
        sub = true;
        continue;
      }
      if (src.startsWith("$(", i)) {
        i += 2;
        const inner = readBalanced(")");
        if (inner === undefined || !isReadOnlyShell(inner)) return undefined;
        text += "sub";
        sub = true;
        continue;
      }
      if (ch === "$") return undefined;
      if (ch === " " || ch === "\t" || ch === "\n" || ";&|<>()".includes(ch)) break;
      text += ch;
      i += 1;
    }
    if (i === start && text === "") return undefined;
    return {
      text,
      sub,
      assignment: /^[A-Za-z_][A-Za-z0-9_]*=/.test(text),
    };
  };

  const parseRedirect = (): "ok" | "fail" | "no" => {
    if (src.startsWith("<(", i) || src.startsWith(">(", i)) return "no";
    const start = i;
    let j = i;
    while (/[0-9]/.test(src[j] ?? "")) j += 1;
    if (j > i && (src[j] === ">" || src[j] === "<")) i = j;
    else if (j > i) {
      i = start;
    }
    const two = src.slice(i, i + 2);
    let op = "";
    if (two === ">>" || two === ">&" || two === "&>" || two === ">|" || two === "<>" || two === "<&") {
      op = two;
      i += 2;
    } else if (src[i] === ">" || src[i] === "<") {
      op = src[i] ?? "";
      i += 1;
    } else {
      i = start;
      return "no";
    }
    skipSpace();
    // `2>&1` duplicates a descriptor. It does not create a file.
    if (op === ">&" || op === "<&" || src[i] === "&") {
      if (src[i] === "&") i += 1;
      if (src[i] === "-" || /[0-9]/.test(src[i] ?? "")) {
        if (src[i] === "-") i += 1;
        else while (/[0-9]/.test(src[i] ?? "")) i += 1;
        return "ok";
      }
    }
    const target = parseWord();
    if (!target) return "fail";
    if (target.sub) stage.substituted = true;
    if (op.includes(">") && target.text !== "/dev/null") stage.writes = true;
    return "ok";
  };

  while (i < src.length) {
    skipSpace();
    if (i >= src.length) break;
    if (src[i] === "#") {
      while (i < src.length && src[i] !== "\n") i += 1;
      continue;
    }
    if (src[i] === "\n") {
      if (!dangling) endPipeline();
      i += 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      if (dangling || (stage.argv.length === 0 && !stage.writes)) return undefined;
      endPipeline();
      dangling = true;
      i += 2;
      continue;
    }
    if (src[i] === ";") {
      if (dangling) return undefined;
      endPipeline();
      i += 1;
      continue;
    }
    if (two === "|&") {
      if (dangling || stage.argv.length === 0) return undefined;
      endStage();
      dangling = true;
      i += 2;
      continue;
    }
    if (src[i] === "|") {
      if (dangling || stage.argv.length === 0) return undefined;
      endStage();
      dangling = true;
      i += 1;
      continue;
    }
    // A background job is a second program we do not get to see finish.
    if (src[i] === "&") return undefined;
    const redirect = parseRedirect();
    if (redirect === "fail") return undefined;
    if (redirect === "ok") {
      dangling = false;
      continue;
    }
    const word = parseWord();
    if (!word) return undefined;
    dangling = false;
    if (word.sub) stage.substituted = true;
    if (word.assignment && stage.argv.length === 0) continue;
    if (stage.argv.length === 0 && word.sub) stage.commandFromSub = true;
    stage.argv.push(word.text);
  }
  if (dangling) return undefined;
  endPipeline();
  return pipelines;
}

function blank(): Stage {
  return { argv: [], writes: false, substituted: false, commandFromSub: false };
}
