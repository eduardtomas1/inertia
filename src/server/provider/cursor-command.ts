import { basename } from "node:path";

const WINDOWS_EXECUTABLE_EXTENSION = /\.(?:bat|cmd|exe|ps1)$/iu;

/**
 * Cursor ships both a dedicated `cursor-agent` binary and an editor launcher.
 * The latter exposes agent commands beneath its `agent` subcommand.
 */
export function cursorAgentCommandArgs(
  executable: string,
  args: readonly string[],
): string[] {
  const stem = basename(executable)
    .replace(WINDOWS_EXECUTABLE_EXTENSION, "")
    .toLowerCase();
  return stem === "cursor" ? ["agent", ...args] : [...args];
}

/**
 * Grok Build 2.0's unified installer links a free `cursor-agent` (and `agent`)
 * to its own agent host, which answers `--version` as
 * `grok 2.0.15 (…) [unified]` and serves Grok over ACP. That binary is not the
 * Cursor CLI, so Cursor discovery and the Cursor harness both refuse it.
 */
export const CURSOR_GROK_AGENT_HOST_MESSAGE =
  "This cursor-agent is Grok Build's agent host, not the Cursor CLI. To chat with Grok Build, use the Grok provider; for Cursor, install the Cursor CLI or choose its cursor-agent.";

export function cursorVersionIsGrokAgentHost(versionOutput: string): boolean {
  return /^\s*grok\s+v?\d/imu.test(versionOutput) || /\[unified\]/iu.test(versionOutput);
}
