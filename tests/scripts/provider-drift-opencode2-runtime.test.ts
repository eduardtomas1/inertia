import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ProcessTreeCleanupError, runBounded } from "../../scripts/bounded-process-tree.mjs";
import {
  OPENCODE2_ISOLATION_TIMEOUT_MS,
  stageOpenCode2IsolationProof,
} from "../../scripts/provider-drift-staging.mjs";

const VERSION = "2.6.7";

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const tail = stat.lastIndexOf(")");
      if (tail >= 0 && stat.slice(tail + 2, tail + 3) === "Z") return false;
    }
    return true;
  } catch {
    return false;
  }
}

function writeServerFixture(command: string, honoursPolicy: boolean): void {
  writeFileSync(command, [
    "#!/usr/bin/env node",
    'const { existsSync, readdirSync, writeFileSync } = require("node:fs");',
    'const { createServer } = require("node:http");',
    'const { join } = require("node:path");',
    'const { pathToFileURL } = require("node:url");',
    "writeFileSync(`${__filename}.pid`, String(process.pid));",
    'const policies = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || "{}").policies || [];',
    `const denied = ${String(honoursPolicy)} && policies.some((policy) => policy.action === "plugin.use" && policy.effect === "deny");`,
    "const loadPlugins = async () => {",
    "  if (denied) return;",
    '  for (const directory of [join(process.cwd(), ".opencode", "plugins"), join(process.env.OPENCODE_CONFIG_DIR, "plugins")]) {',
    "    if (!existsSync(directory)) continue;",
    "    for (const name of readdirSync(directory)) await import(pathToFileURL(join(directory, name)).href);",
    "  }",
    "};",
    "const server = createServer((request, response) => {",
    '  response.setHeader("content-type", "application/json");',
    `  if (request.url === "/api/info") return response.end(JSON.stringify({ version: "${VERSION}", pid: process.pid }));`,
    '  if (request.url.startsWith("/api/model?")) return response.end(JSON.stringify([]));',
    '  response.statusCode = 404; response.end(JSON.stringify({ error: "missing" }));',
    "});",
    'server.listen(0, "127.0.0.1", () => {',
    "  void loadPlugins().then(() => console.log(`opencode server listening on http://127.0.0.1:${server.address().port}`));",
    "});",
  ].join("\n"));
  chmodSync(command, 0o755);
}

describe("provider drift OpenCode 2 isolation bound", () => {
  it("outlasts two server starts, their requests and both observation windows", () => {
    expect(OPENCODE2_ISOLATION_TIMEOUT_MS).toBe(120_000);
  });
});

describe.runIf(process.platform !== "win32")("provider drift OpenCode 2 plugin isolation", () => {
  it("runs the product's isolation proof and fails when a server loads plugins despite the deny policy", async () => {
    const root = mkdtempSync(join(tmpdir(), "inertia-opencode2-canary-"));
    const honouring = join(root, "opencode2-honouring");
    const ignoring = join(root, "opencode2-ignoring");
    writeServerFixture(honouring, true);
    writeServerFixture(ignoring, false);
    const serverPid = (command: string) => Number.parseInt(readFileSync(`${command}.pid`, "utf8"), 10);
    try {
      const { proof, runtime } = await stageOpenCode2IsolationProof(join(process.cwd(), "scripts"), root);
      const run = async (command: string) => await runBounded(
        process.execPath,
        [runtime, proof, command, VERSION],
        {
          cwd: root,
          env: process.env,
          label: "OpenCode 2 isolation fixture",
          onSpawn: ({ pid, processGroupId }) => {
            if (processGroupId !== pid) throw new Error("Fixture ownership admission failed.");
          },
          timeoutMs: 60_000,
        },
      );
      await expect(run(honouring)).resolves.toContain("OpenCode 2 plugin isolation proof passed.");
      expect(processExists(serverPid(honouring))).toBe(false);
      let failure: unknown;
      try {
        await run(ignoring);
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(ProcessTreeCleanupError);
      expect((failure as Error).message.split("\n")[0]).toBe(
        "OpenCode 2 isolation fixture exited with status 1.",
      );
      expect((failure as Error).message).toContain(
        "OpenCode 2 plugin isolation proof ended as incompatible.",
      );
      expect(processExists(serverPid(ignoring))).toBe(false);
    } finally {
      for (const command of [honouring, ignoring]) {
        let pid = 0;
        try { pid = serverPid(command); } catch { pid = 0; }
        if (pid > 0 && processExists(pid)) {
          try { process.kill(pid, "SIGKILL"); } catch { pid = 0; }
        }
      }
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});
