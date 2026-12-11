/**
 * Recognizes Etendo/Openbravo build, database and deploy actions in shell
 * command text an agent asks to run. The matcher only reports a match when an
 * Ant or Gradle program is invoked (directly, through a wrapper, or inside a
 * nested shell) with an ERP task as an operand, so unrelated commands that
 * merely mention a task name (grep, echo, git commit messages) do not match.
 *
 * Command text is untrusted provider output. Inspection is bounded: oversized
 * text that names an ERP task is reported as a match rather than parsed.
 */

export type ErpBuildTool = "ant" | "gradle";

export interface ErpBuildCommandMatch {
  tool: ErpBuildTool;
  /** ERP tasks named by the invocation, as written (without a Gradle `:` path). */
  tasks: string[];
  /** True when the command was too large to parse and named an ERP task. */
  uninspected?: true;
}

export const MAX_INSPECTED_COMMAND_CHARS = 64 * 1024;
const MAX_NESTED_SHELL_DEPTH = 4;
const MAX_SEGMENTS = 512;

/**
 * Tasks shared by Openbravo's Ant build and Etendo's Gradle plugin that update
 * or recreate the database, compile and deploy the application, or export
 * database state into the sources.
 */
const ERP_TASKS: ReadonlySet<string> = new Set([
  "update.database",
  "update.database.mod",
  "update.database.script",
  "create.database",
  "create.database.script",
  "export.database",
  "export.config.script",
  "export.sample.data",
  "import.sample.data",
  "install.source",
  "install",
  "smartbuild",
  "compile",
  "compile.complete",
  "compile.complete.deploy",
  "compile.complete.development",
  "compile.development",
  "compile.deploy",
  "deploy.context",
  "apply.modules",
  "apply.module",
  "uninstall.module",
  "activate.database",
  "generate.entities",
  "war",
  // Openbravo Ant targets that rebuild the core, WAD and translation libraries.
  "core.lib",
  "wad.lib",
  "trl.lib",
]);
/** Tasks too short or generic to recognize from a Gradle abbreviation. */
const UNABBREVIATED_TASKS: ReadonlySet<string> = new Set(["core.lib", "wad.lib", "trl.lib"]);

/** Prefixes that extend the tasks above (for example `update.database.force`). */
const ERP_TASK_PREFIXES: readonly string[] = [
  "update.database.",
  "create.database.",
  "export.database.",
  "compile.complete.",
];

/** Cheap pre-filter: every match names Ant or Gradle somewhere in the text. */
const TOOL_MENTION = /ant|gradle/iu;
/** Oversized text is only refused when it names a build tool and an ERP task. */
const OVERSIZED_TOOL = /\b(?:ant|gradlew?)\b/iu;
const OVERSIZED_TASK = /\b(?:update\.database|create\.database|export\.database|install|smartbuild|compile|deploy\.context|core\.lib|wad\.lib|trl\.lib)/iu;

const NESTED_SHELLS: ReadonlySet<string> = new Set([
  "bash", "sh", "zsh", "dash", "ksh", "fish", "ash",
]);
const POWERSHELLS: ReadonlySet<string> = new Set(["powershell", "pwsh"]);

/** Wrapper programs and the options of each that take a separate value. */
const WRAPPERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["sudo", new Set(["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-U", "-T", "--user", "--group", "--chdir", "--host", "--prompt"])],
  ["doas", new Set(["-u", "-C"])],
  ["env", new Set(["-u", "--unset", "-C", "--chdir"])],
  ["nohup", new Set()],
  ["time", new Set(["-f", "-o", "--format", "--output"])],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n", "-p", "--class", "--classdata"])],
  ["timeout", new Set(["-s", "-k", "--signal", "--kill-after"])],
  ["stdbuf", new Set(["-i", "-o", "-e"])],
  ["exec", new Set(["-a"])],
  ["command", new Set()],
  ["builtin", new Set()],
  ["caffeinate", new Set(["-t", "-w"])],
  ["unbuffer", new Set()],
  ["call", new Set()],
  ["start", new Set()],
]);
/** Wrappers whose first operand is an argument (a duration), not the program. */
const WRAPPERS_WITH_LEADING_OPERAND: ReadonlySet<string> = new Set(["timeout"]);

const ANT_OPTIONS_WITH_VALUES: ReadonlySet<string> = new Set([
  "-f", "-file", "-buildfile", "-l", "-logfile", "-lib", "-logger", "-listener",
  "-propertyfile", "-inputhandler", "-find", "-s", "-nice", "-main",
]);
const GRADLE_OPTIONS_WITH_VALUES: ReadonlySet<string> = new Set([
  "-p", "--project-dir", "-b", "--build-file", "-c", "--settings-file",
  "-g", "--gradle-user-home", "-I", "--init-script", "--include-build",
  "--project-cache-dir", "--console", "--warning-mode", "--max-workers",
  "--priority", "-M", "--write-verification-metadata", "-F",
  "--dependency-verification", "--update-locks", "--configuration-cache-problems",
  // Task options whose value can spell a task name (`help --task smartbuild`,
  // `dependencies --configuration compile`).
  "--task", "--configuration", "--dependency", "--tests",
]);
const JAVA_LAUNCHERS: ReadonlyMap<string, ErpBuildTool> = new Map([
  ["org.gradle.wrapper.gradlewrappermain", "gradle"],
  ["org.gradle.launcher.gradlemain", "gradle"],
  ["org.apache.tools.ant.main", "ant"],
  ["org.apache.tools.ant.launch.launcher", "ant"],
]);
const GRADLE_EXCLUDE_OPTIONS: ReadonlySet<string> = new Set(["-x", "--exclude-task"]);

export function isErpBuildTask(task: string): boolean {
  const normalized = task.trim().toLowerCase();
  const name = normalized.includes(":") ? normalized.slice(normalized.lastIndexOf(":") + 1) : normalized;
  if (name.length === 0) return false;
  return ERP_TASKS.has(name) || ERP_TASK_PREFIXES.some((prefix) => name.startsWith(prefix) && name.length > prefix.length);
}

/**
 * Gradle runs a task from any unambiguous prefix of its name
 * (`./gradlew smartb`). Short prefixes are ignored: they are rarely typed and
 * would collide with ordinary tasks.
 */
function isGradleTaskAbbreviation(task: string): boolean {
  const normalized = task.trim().toLowerCase();
  const name = normalized.includes(":") ? normalized.slice(normalized.lastIndexOf(":") + 1) : normalized;
  return /^[a-z][a-z.]{3,}$/u.test(name)
    && [...ERP_TASKS].some((erpTask) => !UNABBREVIATED_TASKS.has(erpTask) && erpTask.startsWith(name));
}

/**
 * Returns the ERP action the command would run, or null. Never throws on
 * malformed input.
 */
export function matchErpBuildCommand(command: unknown): ErpBuildCommandMatch | null {
  if (typeof command !== "string" || command.length === 0) return null;
  if (!TOOL_MENTION.test(command)) return null;
  if (command.length > MAX_INSPECTED_COMMAND_CHARS) {
    return uninspectedMatch(command);
  }
  const budget: InspectionBudget = { remaining: MAX_INSPECTION_STEPS };
  const match = matchCommandText(command, 0, budget);
  if (match || budget.remaining > 0) return match;
  return uninspectedMatch(command);
}

/**
 * Gradle abbreviations of ERP tasks, looked up in constant time: prefixes that
 * end inside a name part (`smartb`, `update.data`), and whole leading parts
 * that name a single task (`deploy`, `generate`). A leading part shared by
 * several tasks (`export`, `update`) is ambiguous to Gradle and an ordinary
 * word here.
 */
const UNINSPECTED_ABBREVIATIONS: ReadonlySet<string> = new Set(
  [...ERP_TASKS]
    .filter((task) => !UNABBREVIATED_TASKS.has(task))
    .flatMap((task) => Array.from({ length: Math.max(0, task.length - 4) }, (_, index) => task.slice(0, index + 4)))
    .filter((prefix) => /^[a-z][a-z.]{3,}$/u.test(prefix) && !prefix.endsWith(".") && !ERP_TASKS.has(prefix)
      && (![...ERP_TASKS].some((task) => task.startsWith(`${prefix}.`))
        || [...ERP_TASKS].filter((task) => task.startsWith(prefix)).length === 1)),
);

/**
 * Text the matcher could not fully inspect (too long, too many substitutions,
 * nested too deep) is refused when it names Ant or Gradle and any ERP task,
 * including a Gradle abbreviation of one, so the limits fail closed. Every
 * word is checked; each check is a set lookup.
 */
function uninspectedMatch(command: string): ErpBuildCommandMatch | null {
  if (!OVERSIZED_TOOL.test(command)) return null;
  const gradle = /gradle/iu.test(command);
  for (const found of command.matchAll(/[A-Za-z][\w.:-]*/gu)) {
    const word = found[0].toLowerCase();
    const name = word.includes(":") ? word.slice(word.lastIndexOf(":") + 1) : word;
    if (isErpBuildTask(name) || (gradle && UNINSPECTED_ABBREVIATIONS.has(name))) {
      return { tool: gradle ? "gradle" : "ant", tasks: [], uninspected: true };
    }
  }
  // Also any core task inside a longer word, as before every task was checked.
  return OVERSIZED_TASK.test(command) ? { tool: gradle ? "gradle" : "ant", tasks: [], uninspected: true } : null;
}

interface InspectionBudget {
  remaining: number;
}

/** Simple commands inspected per call; pathological text stops early. */
const MAX_INSPECTION_STEPS = 4_096;
/** Operands of an unmodelled launcher searched for an Ant, Gradle or shell start. */
const MAX_LAUNCHER_OPERANDS = 64;

/**
 * Launchers that run a quoted operand as a command string. Only their quoted
 * operands are read as commands; a quoted operand of any other program is a
 * message, a file name or other data (`python3 notify.py "ant smartbuild
 * finished"`, `svn commit -m "ant smartbuild fix"`).
 */
const QUOTED_COMMAND_LAUNCHERS: ReadonlySet<string> = new Set([
  "watch", "flock", "script", "tmux", "screen", "parallel", "entr", "watchexec", "pueue", "at", "batch",
  "iex", "invoke-expression",
]);
/**
 * Options after which other programs take a command string to run
 * (`nix-shell --run`, `npx -c`, `nodemon --exec`, `sg erp -c`, `xterm -e`).
 */
const COMMAND_STRING_OPTIONS: ReadonlySet<string> = new Set(["-c", "--command", "--run", "--exec", "--call", "-e"]);
/** The same options written with an attached value (`nodemon --exec=CMD`). */
const ATTACHED_COMMAND_STRING_OPTION = /^--(?:command|run|exec|call)=/u;
/**
 * Coding-agent CLIs: their `-c`/`-e` take configuration or a prompt, not a
 * command to run (`codex -c model=…`, `claude -c` continues a conversation).
 */
const AGENT_CLIS: ReadonlySet<string> = new Set([
  "claude", "codex", "opencode", "gemini", "grok", "pi", "cursor-agent", "agy", "antigravity", "aider", "amp", "goose",
]);
/**
 * Interpreters whose `-c`/`-e` operand is program code, not a shell command.
 * A build started from that code (`python3 -c "os.system(...)"`) is a
 * subprocess the matcher does not recognize, as the user guide says.
 */
const CODE_INTERPRETERS = /^(?:python[\d.]*|py|pypy[\d.]*|node|nodejs|deno|bun|perl[\d.]*|ruby|irb|php[\d.]*|lua(?:jit)?[\d.]*|r|rscript|julia|osascript|groovy|jshell|scala|kotlin|tclsh[\d.]*|wish|guile|racket|sbcl|ghc|runghc|erl|elixir)$/u;

/**
 * `scanLaunchers` is false for text that only counts when it starts a command
 * itself (a quoted operand of an unmodelled launcher), so prose that merely
 * mentions a build is not read as one.
 */
function matchCommandText(
  command: string,
  depth: number,
  budget: InspectionBudget,
  scanLaunchers = true,
): ErpBuildCommandMatch | null {
  const { text, shellScripts } = withoutHereDocuments(command.replace(/\\\r?\n/gu, " "));
  const { segments, substitutions, truncated } = splitSegments(text);
  for (let index = 0; index < segments.length; index += 1) {
    if (budget.remaining <= 0) return null;
    const segment = segments[index]!;
    const { words, quoted } = tokenize(segment.text);
    const match = matchSegment(words, depth, budget, quoted, scanLaunchers);
    if (match) return match;
    const next = segments[index + 1];
    if (!segment.pipesIntoNext || !next) continue;
    if (!isBareShellStage(tokenize(next.text).words)) continue;
    // Text printed into a shell's standard input runs as a script.
    const scripts = pipedScripts(words, quoted);
    if (depth >= MAX_NESTED_SHELL_DEPTH) {
      // Nested too deep to inspect: fail closed (see uninspectedMatch).
      if (scripts.some((script) => TOOL_MENTION.test(script))) budget.remaining = 0;
      continue;
    }
    for (const script of scripts) {
      const piped = matchCommandText(script, depth + 1, budget);
      if (piped) return piped;
    }
  }
  const quotedBodies = quotedSubstitutions(text);
  if (depth >= MAX_NESTED_SHELL_DEPTH) {
    // Nested too deep to inspect: fail closed when what is left names a build
    // tool (see uninspectedMatch).
    const left = [...shellScripts, ...substitutions, ...quotedBodies.bodies];
    if (left.some((body) => TOOL_MENTION.test(body)) || ((truncated || quotedBodies.truncated) && TOOL_MENTION.test(text))) {
      budget.remaining = 0;
    }
    return null;
  }
  for (const body of [...shellScripts, ...substitutions, ...quotedBodies.bodies]) {
    const match = matchCommandText(body, depth + 1, budget);
    if (match) return match;
  }
  // Substitutions past the cap were not inspected: fail closed, so the caller
  // refuses text that names an ERP tool and task instead of allowing it.
  if (truncated || quotedBodies.truncated) budget.remaining = 0;
  return null;
}

/** What a pipeline stage writes into a shell: its quoted words, or echo/printf's operands. */
function pipedScripts(words: readonly string[], quoted: readonly boolean[]): string[] {
  const start = commandStart(words);
  if (start >= words.length) return [];
  const scripts = words.slice(start + 1).filter((word, offset) => quoted[start + 1 + offset] && TOOL_MENTION.test(word));
  const program = programName(words[start]!);
  if (program === "echo" || program === "printf") scripts.push(words.slice(start + 1).join(" "));
  return scripts.slice(0, MAX_LAUNCHER_OPERANDS);
}

/** A shell stage that runs its standard input: no `-c`, and no script file operand. */
function isBareShellStage(words: readonly string[]): boolean {
  const start = commandStart(words);
  if (start >= words.length || !NESTED_SHELLS.has(programName(words[start]!))) return false;
  const args = words.slice(start + 1);
  const options = parseShellOptions(args);
  return !options.command && options.commandText === undefined
    && (options.stdin || options.operandIndex >= args.length);
}

const HERE_DOCUMENT = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/u;
const SHELL_CONSUMER = /^\s*(?:(?:sudo|doas|exec|command)\s+)?(?:\S*[\\/])?(?:bash|sh|zsh|dash|ksh|fish|ash|pwsh|powershell)(?:\.exe)?(?=\s|$)/iu;

/**
 * Removes here-document bodies from the command text. A body is a script only
 * when a shell reads it (`bash <<EOF`); otherwise it is data written to a
 * file or another program and must not be read as commands.
 */
function withoutHereDocuments(command: string): { text: string; shellScripts: string[] } {
  if (!command.includes("<<")) return { text: command, shellScripts: [] };
  const lines = command.split("\n");
  const kept: string[] = [];
  const shellScripts: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    kept.push(line);
    const heredoc = HERE_DOCUMENT.exec(line);
    if (!heredoc || line.includes("<<<")) continue;
    const delimiter = heredoc[2]!;
    const body: string[] = [];
    let end = index + 1;
    while (end < lines.length && lines[end]!.replace(/^\t+/u, "").trimEnd() !== delimiter) {
      body.push(lines[end]!);
      end += 1;
    }
    if (SHELL_CONSUMER.test(line.slice(0, heredoc.index)) || pipesIntoShell(line.slice(heredoc.index + heredoc[0].length))) {
      shellScripts.push(body.join("\n"));
    }
    index = end;
  }
  return { text: kept.join("\n"), shellScripts };
}

/** Whether the rest of a here-document line pipes into a shell that runs its input. */
function pipesIntoShell(rest: string): boolean {
  const pipe = /(?:^|[^|])\|(?!\|)/u.exec(rest);
  if (!pipe) return false;
  const stage = rest.slice(pipe.index + pipe[0].length).split(/[|;&\n]/u, 1)[0] ?? "";
  return isBareShellStage(tokenize(stage).words);
}

/**
 * Command substitutions inside double quotes (`echo "$(./gradlew smartbuild)"`)
 * still run. Unquoted substitutions are already separate segments.
 */
function quotedSubstitutions(command: string): { bodies: string[]; truncated: boolean } {
  const bodies: string[] = [];
  let quote: "'" | "\"" | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]!;
    if (quote === "'") {
      if (character === "'") quote = null;
      continue;
    }
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (character === "\"") {
      quote = quote === "\"" ? null : "\"";
      continue;
    }
    if (character === "'" && quote === null) {
      quote = "'";
      continue;
    }
    if (quote !== "\"") continue;
    if ((character === "$" && command[index + 1] === "(") || character === "`") {
      if (bodies.length >= MAX_SEGMENTS) return { bodies, truncated: true };
    }
    if (character === "$" && command[index + 1] === "(") {
      let depth = 1;
      let end = index + 2;
      while (end < command.length && depth > 0) {
        if (command[end] === "(") depth += 1;
        else if (command[end] === ")") depth -= 1;
        end += 1;
      }
      bodies.push(command.slice(index + 2, depth === 0 ? end - 1 : end));
      index = end - 1;
    } else if (character === "`") {
      const end = command.indexOf("`", index + 1);
      bodies.push(command.slice(index + 1, end < 0 ? command.length : end));
      index = end < 0 ? command.length : end;
    }
  }
  return { bodies, truncated: false };
}

interface Segment {
  text: string;
  /** The segment's output is piped (`|`, not `||`) into the next segment. */
  pipesIntoNext: boolean;
}

/** Stands for a command substitution's output inside the word it belongs to. */
const SUBSTITUTION_PLACEHOLDER = "__inertia_substitution__";

/**
 * Index of the `)` closing a `$(` or `(` whose body starts at `start`,
 * skipping quoted text, or -1 when it is never closed.
 */
function closingParenthesis(command: string, start: number, limit = command.length): number {
  let depth = 1;
  let quote: "'" | "\"" | null = null;
  for (let index = start; index < limit; index += 1) {
    const character = command[index]!;
    if (quote) {
      if (character === quote) quote = null;
      else if (character === "\\" && quote === "\"") index += 1;
      continue;
    }
    if (character === "'" || character === "\"") quote = character;
    else if (character === "\\") index += 1;
    else if (character === "(") depth += 1;
    else if (character === ")" && (depth -= 1) === 0) return index;
  }
  return -1;
}

/**
 * Adds the bodies of the `$(…)` and backtick substitutions in
 * `command[start, end)` to `into`. Every search stays inside that span, so a
 * brace expansion is scanned once however its substitutions are nested.
 * Returns false when `into` is full and a body was left out.
 */
function collectSubstitutions(command: string, start: number, end: number, into: string[]): boolean {
  for (let index = start; index < end; index += 1) {
    const character = command[index]!;
    if (!((character === "$" && command[index + 1] === "(") || character === "`")) continue;
    if (into.length >= MAX_SEGMENTS) return false;
    const bodyStart = index + (character === "`" ? 1 : 2);
    let close = -1;
    if (character === "`") {
      for (let cursor = bodyStart; cursor < end; cursor += 1) {
        if (command[cursor] === "`") {
          close = cursor;
          break;
        }
      }
    } else {
      close = closingParenthesis(command, bodyStart, end);
    }
    const bodyEnd = close < 0 ? end : close;
    into.push(command.slice(bodyStart, bodyEnd));
    index = bodyEnd;
  }
  return true;
}

/** Index just past the `}` closing a `${` whose body starts at `start`. */
function closingBrace(command: string, start: number): number {
  let depth = 1;
  for (let index = start; index < command.length; index += 1) {
    if (command[index] === "{") depth += 1;
    else if (command[index] === "}" && (depth -= 1) === 0) return index + 1;
  }
  return command.length;
}

/**
 * Splits shell text into simple-command segments on control operators and
 * grouping. Quoted text stays in its segment so a quoted argument (an echo or a
 * commit message) is never read as a command; nested shells are re-parsed
 * from their own argument instead. A parameter expansion (`${HOME}`) stays in
 * its word, and an unquoted command substitution (`$(pwd)`, `` `pwd` ``)
 * leaves a placeholder word while its body is returned to be checked as a
 * command of its own. Braces group commands only as standalone words.
 */
function splitSegments(command: string): { segments: Segment[]; substitutions: string[]; truncated: boolean } {
  const segments: Segment[] = [];
  const substitutions: string[] = [];
  let truncated = false;
  let current = "";
  let quote: "'" | "\"" | null = null;
  const push = (pipesIntoNext: boolean): void => {
    const text = current.trim();
    if (text.length > 0) segments.push({ text, pipesIntoNext });
    current = "";
  };
  const wordStart = (): boolean => current.length === 0 || /\s$/u.test(current);
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index]!;
    if (quote) {
      current += character;
      if (character === quote) quote = null;
      else if (character === "\\" && quote === "\"" && index + 1 < command.length) {
        current += command[index + 1]!;
        index += 1;
      }
      continue;
    }
    if (character === "'" || character === "\"") {
      quote = character;
      current += character;
      continue;
    }
    if (character === "#" && wordStart()) {
      // A comment runs to the end of the line and is never executed.
      const end = command.indexOf("\n", index);
      index = end < 0 ? command.length : end - 1;
      continue;
    }
    if (character === "\\" && index + 1 < command.length && command[index + 1] !== "\n") {
      // A POSIX escape keeps the next character literal; a Windows path keeps
      // its separator. Either way the pair stays inside the current word.
      current += character + command[index + 1]!;
      index += 1;
      continue;
    }
    if (character === "$" && command[index + 1] === "{") {
      const end = closingBrace(command, index + 2);
      // The expansion stays in the word, but a substitution inside it, as in
      // `${X:-$(ant smartbuild)}`, still runs.
      if (!collectSubstitutions(command, index + 2, end, substitutions)) truncated = true;
      current += command.slice(index, end);
      index = end - 1;
      continue;
    }
    if ((character === "$" && command[index + 1] === "(") || character === "`") {
      const bodyStart = index + (character === "`" ? 1 : 2);
      const close = character === "`" ? command.indexOf("`", bodyStart) : closingParenthesis(command, bodyStart);
      const bodyEnd = close < 0 ? command.length : close;
      if (substitutions.length < MAX_SEGMENTS) substitutions.push(command.slice(bodyStart, bodyEnd));
      else truncated = true;
      current += SUBSTITUTION_PLACEHOLDER;
      index = bodyEnd;
      continue;
    }
    if ((character === "{" || character === "}") && !(wordStart() && /^(?:\s|$|[;|&)])/u.test(command.slice(index + 1, index + 2)))) {
      // Brace expansion or a literal brace inside a word.
      current += character;
      continue;
    }
    if (character === "|") {
      const pipe = command[index - 1] !== "|" && command[index + 1] !== "|";
      push(pipe);
      continue;
    }
    if (";&\n\r(){}".includes(character)) {
      push(false);
      continue;
    }
    current += character;
  }
  push(false);
  return { segments, substitutions, truncated };
}

interface Words {
  words: string[];
  /** Whether any part of each word was quoted (an argument, not a command). */
  quoted: boolean[];
}

/** Quote-aware word splitting; quotes are removed, escapes kept literal. */
function tokenize(segment: string): Words {
  const words: string[] = [];
  const quoted: boolean[] = [];
  let current = "";
  let started = false;
  let wasQuoted = false;
  let quote: "'" | "\"" | null = null;
  for (let index = 0; index < segment.length; index += 1) {
    const character = segment[index]!;
    if (quote) {
      if (character === quote) quote = null;
      else if (character === "\\" && quote === "\"" && "\"\\$`".includes(segment[index + 1] ?? "")) {
        current += segment[index + 1]!;
        index += 1;
      } else current += character;
      continue;
    }
    if (character === "'" || character === "\"") {
      quote = character;
      started = true;
      wasQuoted = true;
      continue;
    }
    if (/\s/u.test(character)) {
      if (started) {
        words.push(current);
        quoted.push(wasQuoted);
      }
      current = "";
      started = false;
      wasQuoted = false;
      continue;
    }
    if (character === "\\" && index + 1 < segment.length && !/[A-Za-z0-9._-]/u.test(segment[index + 1]!)) {
      // A POSIX escape of a special character. A backslash before a name
      // character is a Windows path separator and is kept.
      current += segment[index + 1]!;
      index += 1;
      started = true;
      continue;
    }
    current += character;
    started = true;
  }
  if (started) {
    words.push(current);
    quoted.push(wasQuoted);
  }
  return { words, quoted };
}

/** Lower-cased program name without directories or Windows launcher suffixes. */
function programName(word: string): string {
  const base = word.split(/[\\/]/u).at(-1) ?? word;
  return base.toLowerCase().replace(/\.(?:exe|bat|cmd|sh|ps1)$/u, "");
}

function isEnvironmentAssignment(word: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/u.test(word);
}

/** Programs that only read, print or store text; their operands are data. */
const TEXT_PROGRAMS: ReadonlySet<string> = new Set([
  "echo", "printf", "print", "grep", "egrep", "fgrep", "rg", "ag", "ack", "git", "gh", "glab",
  "cat", "less", "more", "head", "tail", "sed", "awk", "gawk", "man", "info", "which", "whereis",
  "type", "ls", "dir", "find", "tree", "wc", "sort", "uniq", "diff", "jq", "yq", "curl", "wget",
  "code", "vim", "vi", "nvim", "nano", "emacs", "open", "xdg-open", "touch", "mkdir", "rm",
  "rmdir", "cp", "mv", "ln", "chmod", "chown", "stat", "file", "test", "[", "[[", "read",
  "export", "set", "alias", "unalias", "history", "tee", "write-host", "write-output",
  "select-string", "get-content", "set-content", "out-file", "add-content", "findstr",
  "zgrep", "zegrep", "zfgrep", "xzgrep", "bzgrep", "lzgrep", "zstdgrep", "ggrep", "gegrep", "gfgrep",
  "ugrep", "pcregrep", "pcre2grep", "gsed", "notify-send",
]);
/** Programs whose position inside another command's operands still starts a command. */
const COMMAND_STARTS: ReadonlySet<string> = new Set([
  "ant", "gradle", "gradlew", "java", "eval", "su", "ssh", "cmd", ...NESTED_SHELLS, ...POWERSHELLS,
]);

/** Index of the program word, after PowerShell's call operator, environment assignments and wrappers. */
function commandStart(words: readonly string[]): number {
  let index = 0;
  // PowerShell's call operator and leading environment assignments.
  while (index < words.length && (words[index] === "&" || words[index] === "." || isEnvironmentAssignment(words[index]!))) {
    index += 1;
  }
  for (let wrappers = 0; index < words.length && wrappers < 8; wrappers += 1) {
    const name = programName(words[index]!);
    const valued = WRAPPERS.get(name);
    if (!valued) break;
    index += 1;
    while (index < words.length) {
      const word = words[index]!;
      if (isEnvironmentAssignment(word)) {
        index += 1;
      } else if (word.startsWith("-") || (name === "start" && word.startsWith("/"))) {
        index += valued.has(word) ? 2 : 1;
      } else if (name === "start" && word.length === 0) {
        index += 1;
      } else break;
    }
    if (WRAPPERS_WITH_LEADING_OPERAND.has(name) && index < words.length) index += 1;
  }
  return index;
}

function matchSegment(
  words: readonly string[],
  depth: number,
  budget: InspectionBudget,
  quoted: readonly boolean[] = [],
  scanLaunchers = true,
): ErpBuildCommandMatch | null {
  if (budget.remaining <= 0) return null;
  budget.remaining -= 1;
  const index = commandStart(words);
  if (index >= words.length) return null;
  const program = programName(words[index]!);
  const args = words.slice(index + 1);

  if (NESTED_SHELLS.has(program) || program === "cmd" || POWERSHELLS.has(program)) {
    return matchNestedShell(program, args, depth, budget);
  }
  if (program === "java") {
    const launcher = args.findIndex((arg) => JAVA_LAUNCHERS.has(arg.toLowerCase()));
    return launcher >= 0
      ? matchTool(JAVA_LAUNCHERS.get(args[launcher]!.toLowerCase())!, args.slice(launcher + 1))
      : null;
  }
  if (program === "ant") return matchTool("ant", args);
  if (program === "gradle" || program === "gradlew") return matchTool("gradle", args);
  if (depth >= MAX_NESTED_SHELL_DEPTH) {
    // A launcher nested too deep to inspect fails closed (see uninspectedMatch).
    const launches = program === "su" || program === "eval" || program === "ssh"
      || (scanLaunchers && !TEXT_PROGRAMS.has(program));
    if (launches && args.some((arg) => TOOL_MENTION.test(arg))) budget.remaining = 0;
    return null;
  }
  if (program === "su") return matchNestedShell("su", args, depth, budget);
  if (program === "eval" || program === "ssh") return matchCommandText(args.join(" "), depth + 1, budget);
  if (TEXT_PROGRAMS.has(program) || !scanLaunchers) return null;
  // Launchers this matcher does not model (docker exec, xargs, watch, flock,
  // tmux, Invoke-Expression, a custom wrapper): an unquoted Ant, Gradle or
  // shell invocation among their operands still runs, and so does a quoted
  // operand of a launcher that runs it as a command string.
  const runsQuotedCommands = QUOTED_COMMAND_LAUNCHERS.has(program);
  const takesCommandOptions = !CODE_INTERPRETERS.test(program) && !AGENT_CLIS.has(program);
  for (let offset = 0; offset < Math.min(args.length, MAX_LAUNCHER_OPERANDS); offset += 1) {
    const arg = args[offset]!;
    const attached = takesCommandOptions ? ATTACHED_COMMAND_STRING_OPTION.exec(arg) : null;
    if (attached) {
      const script = arg.slice(attached[0].length);
      if (!TOOL_MENTION.test(script)) continue;
      const match = matchCommandText(script, depth + 1, budget, false);
      if (match) return match;
      continue;
    }
    if (quoted[index + 1 + offset]) {
      const commandOption = takesCommandOptions && offset > 0 && !quoted[index + offset]
        && COMMAND_STRING_OPTIONS.has(args[offset - 1]!);
      if (!(runsQuotedCommands || commandOption) || !TOOL_MENTION.test(arg)) continue;
      const match = matchCommandText(arg, depth + 1, budget, false);
      if (match) return match;
      continue;
    }
    if (!COMMAND_STARTS.has(programName(arg))) continue;
    const match = matchSegment(args.slice(offset), depth + 1, budget, quoted.slice(index + 1 + offset));
    if (match) return match;
  }
  return null;
}

function matchNestedShell(
  program: string,
  args: readonly string[],
  depth: number,
  budget: InspectionBudget,
): ErpBuildCommandMatch | null {
  if (depth >= MAX_NESTED_SHELL_DEPTH) {
    // Nested too deep to inspect: fail closed (see uninspectedMatch).
    if (args.some((arg) => TOOL_MENTION.test(arg))) budget.remaining = 0;
    return null;
  }
  if (program === "cmd") {
    const flag = args.findIndex((arg) => /^\/[ck]$/iu.test(arg));
    return flag >= 0 ? matchCommandText(args.slice(flag + 1).join(" "), depth + 1, budget) : null;
  }
  if (POWERSHELLS.has(program)) {
    const flag = args.findIndex((arg) => /^-(?:c|command)$/iu.test(arg));
    if (flag >= 0) return matchCommandText(args.slice(flag + 1).join(" "), depth + 1, budget);
    const file = args.findIndex((arg) => /^-(?:f|file)$/iu.test(arg));
    return file >= 0 ? matchSegment(args.slice(file + 1), depth + 1, budget) : null;
  }
  if (program === "su") {
    // su takes `-c COMMAND` anywhere among its user and login options.
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]!;
      if (/^-[A-Za-z]*c[A-Za-z]*$/u.test(arg) || arg === "--command") {
        const script = args[index + 1];
        return script === undefined ? null : matchCommandText(script, depth + 1, budget);
      }
      if (arg.startsWith("--command=")) return matchCommandText(arg.slice("--command=".length), depth + 1, budget);
    }
    return null;
  }
  // POSIX shells: `-c` (alone or in a group such as `-lc`) runs the first
  // operand as a script; otherwise the first operand is a script file
  // (`sh gradlew smartbuild`).
  const options = parseShellOptions(args);
  if (options.commandText !== undefined) return matchCommandText(options.commandText, depth + 1, budget);
  const operand = args[options.operandIndex];
  if (operand === undefined) return null;
  if (options.command) return matchCommandText(operand, depth + 1, budget);
  // With -s the operands are arguments to a script read from standard input.
  if (options.stdin) return null;
  return matchSegment(args.slice(options.operandIndex), depth + 1, budget);
}

const SHELL_OPTIONS_WITH_VALUES: ReadonlySet<string> = new Set(["--rcfile", "--init-file"]);

interface ShellOptions {
  /** `-c` was given: the first operand is the script. */
  command: boolean;
  /** `-s` was given: the script comes from standard input. */
  stdin: boolean;
  /** `--command=SCRIPT`. */
  commandText?: string;
  /** Index of the first operand (the args length when there is none). */
  operandIndex: number;
}

/**
 * Reads a POSIX shell's options. Single-letter groups may combine flags
 * (`-euo pipefail -c`); each `o` or `O` in a group takes the next word as its
 * value. `--` or `-` ends the options.
 */
function parseShellOptions(args: readonly string[]): ShellOptions {
  let command = false;
  let stdin = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--" || arg === "-") return { command, stdin, operandIndex: index + 1 };
    if (arg === "--command") {
      command = true;
      continue;
    }
    if (arg.startsWith("--command=")) return { command, stdin, commandText: arg.slice("--command=".length), operandIndex: args.length };
    if (SHELL_OPTIONS_WITH_VALUES.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("--")) continue;
    if (/^[-+][A-Za-z]+$/u.test(arg)) {
      if (arg.startsWith("-") && arg.includes("c")) command = true;
      if (arg.startsWith("-") && arg.includes("s")) stdin = true;
      index += arg.match(/[oO]/gu)?.length ?? 0;
      continue;
    }
    return { command, stdin, operandIndex: index };
  }
  return { command, stdin, operandIndex: args.length };
}

function matchTool(tool: ErpBuildTool, args: readonly string[]): ErpBuildCommandMatch | null {
  const optionsWithValues = tool === "ant" ? ANT_OPTIONS_WITH_VALUES : GRADLE_OPTIONS_WITH_VALUES;
  const excludeOptions: ReadonlySet<string> = tool === "ant" ? new Set() : GRADLE_EXCLUDE_OPTIONS;
  const tasks: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (excludeOptions.has(arg) || optionsWithValues.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    if (isErpBuildTask(arg) || (tool === "gradle" && isGradleTaskAbbreviation(arg))) tasks.push(arg.includes(":") ? arg.slice(arg.lastIndexOf(":") + 1) : arg);
  }
  return tasks.length > 0 ? { tool, tasks } : null;
}
