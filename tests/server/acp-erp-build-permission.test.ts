// @inertia-test-suite portable
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  acpErpBuildPermissionRefusal,
  acpToolCallCommands,
} from "../../src/server/provider/acp-erp-build-permission";
import { createAntigravityAcpHarness } from "../../src/server/provider/antigravity-acp-harness";
import { createCursorAcpHarness } from "../../src/server/provider/cursor-acp-harness";
import { createGrokAcpHarness } from "../../src/server/provider/grok-acp-harness";
import { createKimiAcpHarness } from "../../src/server/provider/kimi-acp-harness";
import { AgentHarnessRegistry, ProviderManager } from "../../src/server/providers";
import {
  portableFixtureRoot,
  portableNodeExecutable,
  removePortableFixture,
  writeNodeFlagExecutable,
  writeNodeSubcommand,
} from "../helpers/portable-provider-fixture";
import { nativeProviderRunInput } from "./model-route-fixture";

const ONE_SHOT = [
  { optionId: "allow", name: "Allow once", kind: "allow_once" as const },
  { optionId: "always", name: "Always reject", kind: "reject_always" as const },
  { optionId: "reject", name: "Reject", kind: "reject_once" as const },
];

function toolCall(fields: Record<string, unknown>) {
  return { toolCallId: "tool-1", title: "Run", ...fields } as never;
}

describe("acpToolCallCommands", () => {
  it("reads the command from the fields providers use and from an execute call's title", () => {
    expect(acpToolCallCommands(toolCall({ kind: "execute", title: "ant smartbuild", rawInput: { command: "ant smartbuild" } })))
      .toEqual(["ant smartbuild", "ant smartbuild"]);
    expect(acpToolCallCommands(toolCall({ kind: "other", rawInput: { cmd: ["bash", "-lc", "cd /srv && ant smartbuild"] } })))
      .toEqual(["bash -lc 'cd /srv && ant smartbuild'"]);
    expect(acpToolCallCommands(toolCall({ rawInput: { CommandLine: "gradlew.bat update.database" } })))
      .toEqual(["gradlew.bat update.database"]);
    expect(acpToolCallCommands(toolCall({ rawInput: { command_line: "a", commandLine: "b", script: "c" } })))
      .toEqual(["a", "b", "c"]);
  });

  it("ignores other tool kinds' titles and malformed or oversized inputs", () => {
    expect(acpToolCallCommands(toolCall({ kind: "read", title: "ant smartbuild notes.md" }))).toEqual([]);
    expect(acpToolCallCommands(toolCall({ kind: "execute", title: "", rawInput: "ant smartbuild" }))).toEqual([]);
    expect(acpToolCallCommands(toolCall({ rawInput: ["ant", "smartbuild"] }))).toEqual([]);
    expect(acpToolCallCommands(toolCall({ rawInput: { command: ["ant", 1] } }))).toEqual([]);
    expect(acpToolCallCommands(toolCall({ rawInput: { command: Array.from({ length: 257 }, () => "ant") } }))).toEqual([]);
    expect(acpToolCallCommands(toolCall({ rawInput: { command: 42, cmd: null } }))).toEqual([]);
  });
});

describe("acpErpBuildPermissionRefusal", () => {
  const smartbuild = toolCall({ kind: "execute", title: "Run", rawInput: { command: "./gradlew smartbuild" } });

  it("rejects once, never persistently, when the chat leaves builds to the user", () => {
    expect(acpErpBuildPermissionRefusal({ toolCall: smartbuild, options: ONE_SHOT }, { erpBuildGuard: true }))
      .toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
  });

  it("cancels the request when no one-shot reject is offered", () => {
    expect(acpErpBuildPermissionRefusal(
      { toolCall: smartbuild, options: [ONE_SHOT[0]!, ONE_SHOT[1]!] },
      { erpBuildGuard: true },
    )).toEqual({ outcome: { outcome: "cancelled" } });
  });

  it("leaves other commands and unguarded chats to the harness's usual policy", () => {
    expect(acpErpBuildPermissionRefusal({ toolCall: smartbuild, options: ONE_SHOT }, {})).toBeNull();
    expect(acpErpBuildPermissionRefusal(
      { toolCall: toolCall({ kind: "execute", title: "./gradlew test", rawInput: { command: "./gradlew test" } }), options: ONE_SHOT },
      { erpBuildGuard: true },
    )).toBeNull();
    expect(acpErpBuildPermissionRefusal(
      { toolCall: toolCall({ kind: "execute", title: "grep smartbuild build.xml" }), options: ONE_SHOT },
      { erpBuildGuard: true },
    )).toBeNull();
  });
});

function permissionAgent(
  root: string,
  binary: string,
  agentName: string,
  capturePath: string,
  requests: readonly Record<string, unknown>[],
): string {
  // Grok starts its ACP server with flags; the others with an `acp` subcommand.
  const flagLaunched = binary === "grok";
  const authMethods = flagLaunched ? `authMethods: [{ id: "cached_token" }], ` : "";
  // Antigravity requires its own permission modes to be advertised.
  const modes = binary === "agy"
    ? `{ currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "accept-edits", name: "Accept edits" }, { id: "auto", name: "Auto" }, { id: "plan", name: "Plan" }] }`
    : `{ currentModeId: "build", availableModes: [{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }] }`;
  const source = `
const fs = require("node:fs");
const readline = require("node:readline");
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const sessionId = "88888888-8888-4888-8888-888888888888";
const requests = ${JSON.stringify(requests)};
const outcomes = [];
let promptId;
let next = 0;
const ask = () => {
  if (next >= requests.length) {
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" } } } });
    return send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
  }
  const index = next;
  next += 1;
  send({ jsonrpc: "2.0", id: 1000 + index, method: "session/request_permission", params: {
    sessionId,
    toolCall: { toolCallId: "tool-" + index, status: "pending", ...requests[index] },
    options: [
      { optionId: "allow-" + index, name: "Allow once", kind: "allow_once" },
      { optionId: "never-" + index, name: "Always reject", kind: "reject_always" },
      { optionId: "reject-" + index, name: "Reject", kind: "reject_once" },
    ],
  } });
};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, ${authMethods}agentInfo: { name: ${JSON.stringify(agentName)}, version: "test" } } });
  if (message.method === "session/new") return send({ jsonrpc: "2.0", id: message.id, result: { sessionId, modes: ${modes}, configOptions: [] } });
  if (message.method === "session/prompt") {
    promptId = message.id;
    return ask();
  }
  if (typeof message.id === "number" && message.id >= 1000) {
    const outcome = message.result?.outcome;
    outcomes.push(outcome?.outcome === "selected" ? outcome.optionId.split("-")[0] : outcome?.outcome ?? "error");
    fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(outcomes));
    return ask();
  }
  if (message.method && message.id !== undefined) return send({ jsonrpc: "2.0", id: message.id, result: {} });
});
`;
  if (flagLaunched) return writeNodeFlagExecutable(root, binary, source);
  const command = portableNodeExecutable(root, binary);
  writeNodeSubcommand(root, "acp", source);
  return command;
}

const REQUESTS = [
  { kind: "execute", title: "./gradlew smartbuild", rawInput: { command: "./gradlew smartbuild" } },
  { kind: "execute", title: "Run tests", rawInput: { command: ["./gradlew", "test"] } },
  { kind: "execute", title: "ant update.database" },
  { kind: "other", title: "Shell", rawInput: { cmd: ["bash", "-lc", "cd /srv/etendo && ./gradlew update.database"] } },
  { kind: "execute", title: "grep -rn smartbuild build.xml", rawInput: { command: "grep -rn smartbuild build.xml" } },
] as const;

describe.each([
  { providerId: "cursor" as const, binary: "cursor-agent", agentName: "Cursor", harness: createCursorAcpHarness },
  { providerId: "kimi" as const, binary: "kimi", agentName: "Kimi Code CLI", harness: createKimiAcpHarness },
  { providerId: "grok" as const, binary: "grok", agentName: "Grok", harness: createGrokAcpHarness },
  { providerId: "antigravity" as const, binary: "agy", agentName: "Antigravity ACP Server", harness: createAntigravityAcpHarness },
])("$providerId ERP build permission gate", ({ providerId, binary, agentName, harness }) => {
  const roots: string[] = [];
  const managers: ProviderManager[] = [];
  afterEach(async () => {
    await Promise.all(managers.splice(0).map(async (manager) => await manager.disposeAll()));
    await Promise.all(roots.splice(0).map(async (root) => await removePortableFixture(root)));
  });

  async function run(erpBuildGuard: boolean): Promise<{ outcomes: string[]; approvals: string[] }> {
    const root = portableFixtureRoot(`${providerId} erp build gate ${erpBuildGuard}`);
    roots.push(root);
    const capturePath = join(root, "outcomes.json");
    const command = permissionAgent(root, binary, agentName, capturePath, REQUESTS);
    const manager = ProviderManager.createForTests(
      { commands: { [providerId]: command } },
      new AgentHarnessRegistry([harness()]),
    );
    managers.push(manager);
    const approvals: string[] = [];
    await expect(manager.run(nativeProviderRunInput({
      providerId,
      conversationId: `${providerId}-erp-build-gate-${erpBuildGuard}`,
      cwd: root,
      prompt: "Apply the module changes",
      interactionMode: "build",
      access: "supervised",
      ...(erpBuildGuard ? { erpBuildGuard: true as const } : {}),
    }), {
      onApproval: (event) => {
        approvals.push(event.request.title);
        manager.respondToApproval(event.conversationId, event.request.requestId, "approve", { runId: event.runId, turnId: event.turnId });
      },
    })).resolves.toMatchObject({ status: "completed" });
    return { outcomes: JSON.parse(readFileSync(capturePath, "utf8")) as string[], approvals };
  }

  it("rejects build, database update and deploy commands once without asking the user", async () => {
    const { outcomes, approvals } = await run(true);
    expect(outcomes).toEqual(["reject", "allow", "reject", "reject", "allow"]);
    expect(approvals).toHaveLength(2);
    expect(approvals.join("\n")).not.toMatch(/smartbuild$|update\.database/u);
  });

  it("asks the user as usual when the chat lets the agent run builds", async () => {
    const { outcomes, approvals } = await run(false);
    expect(outcomes).toEqual(["allow", "allow", "allow", "allow", "allow"]);
    expect(approvals).toHaveLength(REQUESTS.length);
  });
});
