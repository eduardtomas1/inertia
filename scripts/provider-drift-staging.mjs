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
// for three. Hosted runners are much slower: the three-install run passed
// 120 s (run 48649350436 timed out), and the two-install discover run took
// about 160 to 175 s of run 48681959863's 181 s handshake check. 360 s leaves
// about twice that for this positive control and still fits the probe step's
// 25-minute timeout beside the bounded downloads. The canary logs each run's
// duration so drift shows before it fails. The --pure run, the actual
// isolation proof, installs nothing and keeps the ordinary bound.
export const OPENCODE_DISCOVER_TIMEOUT_MS = 360_000;
export const OPENCODE_PURE_TIMEOUT_MS = 20_000;

export function openCodeRuntimeTimeoutMs(mode) {
  if (mode === "discover") return OPENCODE_DISCOVER_TIMEOUT_MS;
  if (mode === "pure") return OPENCODE_PURE_TIMEOUT_MS;
  throw new Error("OpenCode runtime probe mode must be discover or pure.");
}

export const OPENCODE2_ISOLATION_TIMEOUT_MS = 120_000;

export async function stageOpenCode2IsolationProof(scriptsDirectory, workspace) {
  const proof = join(workspace, "opencode2-isolation-proof.cjs");
  await build({
    stdin: {
      contents: [
        'export { probeOpenCodePureIsolation } from "./src/server/provider/opencode-pure-isolation";',
        'export { terminateProcessTreeAndWait } from "./src/server/process-lifecycle";',
        "",
      ].join("\n"),
      loader: "ts",
      resolveDir: join(scriptsDirectory, ".."),
      sourcefile: "opencode2-isolation-proof.ts",
    },
    outfile: proof, bundle: true, format: "cjs", platform: "node", target: "node22",
  });
  const runtime = join(workspace, "provider-drift-opencode2-runtime.mjs");
  await copyFile(join(scriptsDirectory, "provider-drift-opencode2-runtime.mjs"), runtime);
  return { proof, runtime };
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
