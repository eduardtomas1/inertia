import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

// Bundle the production policy itself: no separate, weaker canary allowlist
// and no dependency on Node's version-sensitive TypeScript loader behavior.
export async function stageKimiTerminalAuthPolicy(scriptsDirectory, workspace) {
  const outfile = join(workspace, "kimi-terminal-auth-policy.mjs");
  await build({
    entryPoints: [join(scriptsDirectory, "..", "src", "server", "provider", "acp-terminal-auth.ts")],
    outfile, bundle: true, format: "esm", platform: "node", target: "node22",
  });
  return outfile;
}

// OpenCode 1.19 installs @opencode-ai/plugin into the isolated home before
// provider.list answers when project plugins are allowed: 62-97 s with a cold
// npm cache. Only that discover run gets the longer bound; the --pure run,
// which installs nothing, keeps the ordinary CLI bound.
export const OPENCODE_DISCOVER_TIMEOUT_MS = 120_000;
export const OPENCODE_PURE_TIMEOUT_MS = 20_000;

export function openCodeRuntimeTimeoutMs(mode) {
  if (mode === "discover") return OPENCODE_DISCOVER_TIMEOUT_MS;
  if (mode === "pure") return OPENCODE_PURE_TIMEOUT_MS;
  throw new Error("OpenCode runtime probe mode must be discover or pure.");
}

// Keep the runtime's local import closure together: the isolated workspace has
// its own SDK install and must not resolve cleanup helpers from this checkout.
export async function stageOpenCodeRuntime(scriptsDirectory, workspace) {
  const modules = [
    "provider-drift-opencode-runtime.mjs",
    "provider-drift-process.mjs",
    "bounded-process-tree.mjs",
    "linux-process-group.mjs",
  ];
  await Promise.all(modules.map((name) => copyFile(
    join(scriptsDirectory, name),
    join(workspace, name),
  )));
  return join(workspace, modules[0]);
}
