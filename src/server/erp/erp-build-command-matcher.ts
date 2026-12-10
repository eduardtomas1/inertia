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
]);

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
const OVERSIZED_TASK = /\b(?:update\.database|create\.database|export\.database|install|smartbuild|compile|deploy\.context)/iu;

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
  return /^[a-z][a-z.]{3,}$/u.test(name) && [...ERP_TASKS].some((erpTask) => erpTask.startsWith(name));
}

/**
 * Returns the ERP action the command would run, or null. Never throws on
 * malformed input.
 */
export function matchErpBuildCommand(command: unknown): ErpBuildCommandMatch | null {
  if (typeof command !== "string" || command.length === 0) return null;
  if (!TOOL_MENTION.test(command)) return null;
  if (command.length > MAX_INSPECTED_COMMAND_CHARS) {
    return OVERSIZED_TOOL.test(command) && OVERSIZED_TASK.test(command)
      ? { tool: /gradle/iu.test(command) ? "gradle" : "ant", tasks: [], uninspected: true }
      : null;
  }
  const budget: InspectionBudget = { remaining: MAX_INSPECTION_STEPS };
  const match = matchCommandText(command, 0, budget);
  if (match || budget.remaining > 0) return match;
  return OVERSIZED_TOOL.test(command) && OVERSIZED_TASK.test(command)
    ? { tool: /gradle/iu.test(command) ? "gradle" : "ant", tasks: [], uninspected: true }
    : null;
}

interface InspectionBudget {
  remaining: number;
}

/** Simple commands inspected per call; pathological text stops early. */
const MAX_INSPECTION_STEPS = 4_096;
/** Operands of an unmodelled launcher searched for an Ant, Gradle or shell start. */
const MAX_LAUNCHER_OPERANDS = 64;

function matchCommandText(command: string, depth: number, budget: InspectionBudget): ErpBuildCommandMatch | null {
  const { text, shellScripts } = withoutHereDocuments(command.replace(/\\\r?\n/gu, " "));
  const segments = splitSegments(text);
  for (const segment of segments) {
    if (budget.remaining <= 0) return null;
    const { words, quoted } = tokenize(segment);
    const match = matchSegment(words, depth, budget, quoted);
    if (match) return match;
  }
  if (depth >= MAX_NESTED_SHELL_DEPTH) return null;
  for (const body of [...shellScripts, ...quotedSubstitutions(text)]) {
    const match = matchCommandText(body, depth + 1, budget);
    if (match) return match;
  }
  return null;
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
    if (SHELL_CONSUMER.test(line.slice(0, heredoc.index))) shellScripts.push(body.join("\n"));
    index = end;
  }
  return { text: kept.join("\n"), shellScripts };
}

/**
 * Command substitutions inside double quotes (`echo "$(./gradlew smartbuild)"`)
 * still run. Unquoted substitutions are already separate segments.
 */
function quotedSubstitutions(command: string): string[] {
  const bodies: string[] = [];
  let quote: "'" | "\"" | null = null;
  for (let index = 0; index < command.length && bodies.length < MAX_SEGMENTS; index += 1) {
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
  return bodies;
}

/**
 * Splits shell text into simple-command segments on control operators,
 * command substitutions and grouping. Quoted text stays in its segment so a
 * quoted argument (an echo or a commit message) is never read as a command;
 * nested shells are re-parsed from their own argument instead.
 */
function splitSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | "\"" | null = null;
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
    if (character === "#" && (current.length === 0 || /\s$/u.test(current))) {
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
    if (character === "$" && command[index + 1] === "(") {
      segments.push(current);
      current = "";
      index += 1;
      continue;
    }
    if (";|&\n\r`(){}".includes(character)) {
      segments.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  segments.push(current);
  return segments.map((segment) => segment.trim()).filter((segment) => segment.length > 0);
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
]);
/** Programs whose position inside another command's operands still starts a command. */
const COMMAND_STARTS: ReadonlySet<string> = new Set([
  "ant", "gradle", "gradlew", "java", "eval", "su", "ssh", "cmd", ...NESTED_SHELLS, ...POWERSHELLS,
]);

function matchSegment(
  words: readonly string[],
  depth: number,
  budget: InspectionBudget,
  quoted: readonly boolean[] = [],
): ErpBuildCommandMatch | null {
  if (budget.remaining <= 0) return null;
  budget.remaining -= 1;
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
  if (depth >= MAX_NESTED_SHELL_DEPTH) return null;
  if (program === "su") return matchNestedShell("su", args, depth, budget);
  if (program === "eval" || program === "ssh") return matchCommandText(args.join(" "), depth + 1, budget);
  if (TEXT_PROGRAMS.has(program)) return null;
  // Launchers this matcher does not model (docker exec, xargs, setsid, a
  // custom wrapper): an unquoted Ant, Gradle or shell invocation among their
  // operands still runs.
  for (let offset = 0; offset < Math.min(args.length, MAX_LAUNCHER_OPERANDS); offset += 1) {
    if (quoted[index + 1 + offset] || !COMMAND_STARTS.has(programName(args[offset]!))) continue;
    const match = matchSegment(args.slice(offset), depth + 1, budget);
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
  if (depth >= MAX_NESTED_SHELL_DEPTH) return null;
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
  // POSIX shells and su: `-c`, combined flags such as `-lc` or `-ec`, or (for
  // shells) a script operand (`sh gradlew smartbuild`).
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (/^-[A-Za-z]*c[A-Za-z]*$/u.test(arg) || arg === "--command") {
      const script = args[index + 1];
      return script === undefined ? null : matchCommandText(script, depth + 1, budget);
    }
    if (arg.startsWith("--command=")) return matchCommandText(arg.slice("--command=".length), depth + 1, budget);
    if (program === "su") continue;
    if (arg === "-o" || arg === "+o" || arg === "-O" || arg === "+O") {
      index += 1;
      continue;
    }
    if (arg.startsWith("-") || arg.startsWith("+")) continue;
    return matchSegment(args.slice(index), depth + 1, budget);
  }
  return null;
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
