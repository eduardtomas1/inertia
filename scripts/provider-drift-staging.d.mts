export function stageOpenCodeRuntime(scriptsDirectory: string, workspace: string): Promise<string>;
export function stageKimiTerminalAuthPolicy(scriptsDirectory: string, workspace: string): Promise<string>;
export const OPENCODE_DISCOVER_TIMEOUT_MS: number;
export const OPENCODE_PURE_TIMEOUT_MS: number;
export function openCodeRuntimeTimeoutMs(mode: "discover" | "pure"): number;
