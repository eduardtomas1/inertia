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

/**
 * The same agent host offers the `grok.com` auth method and `x.ai/*` metadata
 * in its ACP initialize, which the Cursor CLI never does. Driving it as Cursor
 * would skip Cursor's login and run Grok under Cursor's name.
 */
export function cursorInitializeIsGrokAgentHost(initialized: {
  authMethods?: unknown;
  _meta?: unknown;
  agentCapabilities?: { _meta?: unknown } | null;
}): boolean {
  const methods = initialized.authMethods;
  if (Array.isArray(methods) && methods.some((method: unknown) => {
    const id = typeof method === "object" && method !== null ? (method as { id?: unknown }).id : undefined;
    return typeof id === "string" && id.toLowerCase() === "grok.com";
  })) return true;
  return [initialized._meta, initialized.agentCapabilities?._meta].some((meta) =>
    typeof meta === "object" && meta !== null && !Array.isArray(meta)
    && Object.keys(meta).some((key) => key.startsWith("x.ai/")));
}
