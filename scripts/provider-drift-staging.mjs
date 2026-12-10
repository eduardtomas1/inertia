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

// With project plugins allowed, OpenCode 1.x installs @opencode-ai/plugin
// (about 62 MB) into each distinct config folder it reads (the global folder,
// OPENCODE_CONFIG_DIR, each project .opencode) and loads plugins only after
// every install finishes. The canary points OPENCODE_CONFIG_DIR at the global
// folder, so it pays two installs, not three. Measured on macOS arm64 from the
// canary's cache state with OpenCode 1.19.6: 63 s for two installs and 97 s
// for three. The three-install run took over 120 s on a hosted runner (run
// 48649350436 timed out), so a runner is at least 1.24x slower: two installs
// should take 80 s or more there. 180 s leaves about twice that for this
// positive control. The --pure run, the actual isolation proof, installs
// nothing and keeps the ordinary bound.
export const OPENCODE_DISCOVER_TIMEOUT_MS = 180_000;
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
