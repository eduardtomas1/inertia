// @inertia-test-suite portable
import { describe, expect, it, vi } from "vitest";

import { AcpSecretRedactor } from "../../src/server/provider/acp-redaction";
import { createAgentHarnessEmitter, type AgentHarnessEvent, type AgentHarnessStartOptions } from "../../src/server/provider/agent-harness";
import {
  createOpenCodeInteractionState,
  handleOpenCodeInteractionEvent,
  openCodeErpBuildCommandRefused,
} from "../../src/server/provider/opencode-sdk-events";
import { OpenCodeRunOwnership } from "../../src/server/provider/opencode-run-ownership";
import { OpenCode2Interactions } from "../../src/server/provider/opencode2-interactions";
import { matchErpBuildCommand } from "../../src/server/erp/erp-build-command-matcher";

describe("openCodeErpBuildCommandRefused", () => {
  it("refuses a shell permission when any parsed command or the full command runs an ERP build action", () => {
    expect(openCodeErpBuildCommandRefused("bash", { patterns: ["cd /srv/etendo", "./gradlew smartbuild"] })).toBe(true);
    expect(openCodeErpBuildCommandRefused("bash", { patterns: ["*"], metadata: { command: "ant update.database" } })).toBe(true);
    expect(openCodeErpBuildCommandRefused("shell", { patterns: ["gradlew.bat compile.complete.deploy"] })).toBe(true);
  });

  it("leaves other permissions, other commands and malformed payloads alone", () => {
    expect(openCodeErpBuildCommandRefused("edit", { patterns: ["./gradlew smartbuild"] })).toBe(false);
    expect(openCodeErpBuildCommandRefused("bash", { patterns: ["./gradlew test", "git status"] })).toBe(false);
    expect(openCodeErpBuildCommandRefused("bash", { patterns: "ant smartbuild", metadata: ["ant smartbuild"] })).toBe(false);
    expect(openCodeErpBuildCommandRefused("bash", { patterns: [42, null], metadata: { command: 7 } })).toBe(false);
    // Only the first 256 parsed commands are inspected.
    expect(openCodeErpBuildCommandRefused("bash", {
      patterns: [...Array.from({ length: 256 }, () => "true"), "ant smartbuild"],
    })).toBe(false);
  });
});

describe("OpenCode SDK harness ERP build gate", () => {
  function ask(
    access: "full" | "supervised",
    erpBuildGuard: boolean,
    properties: Record<string, unknown>,
    type: "permission.asked" | "permission.v2.asked" = "permission.v2.asked",
  ) {
    const replyPermission = vi.fn(async () => undefined);
    const approvals = new Map();
    const ownership = new OpenCodeRunOwnership("msg-1");
    ownership.acceptPrompt("msg-1");
    handleOpenCodeInteractionEvent(
      { type, properties: { id: "perm-1", sessionID: "session-1", ...properties } } as never,
      {
        executable: "/fake/opencode",
        environment: {},
        input: {
          providerId: "opencode",
          harnessId: "opencode-sdk",
          conversationId: "conv-1",
          runId: "run-1",
          turnId: "turn-1",
          cwd: "/project",
          prompt: "hi",
          interactionMode: "build",
          access,
          ...(erpBuildGuard ? { erpBuildGuard: true } : {}),
        },
        callbacks: {},
      } as unknown as AgentHarnessStartOptions,
      { permission: replyPermission, question: vi.fn(async () => undefined), rejectQuestion: vi.fn(async () => undefined) },
      createAgentHarnessEmitter("opencode", "conv-1", {}, "run-1", "turn-1", "/project"),
      approvals,
      new Map(),
      createOpenCodeInteractionState(),
      { messageId: "msg-1", observed: true, activityObserved: false, workingActivityStarted: false },
      ownership,
      "root",
      () => undefined,
    );
    return { replyPermission, approvals };
  }

  it("rejects a guarded ERP build command without asking, on both permission protocols", () => {
    for (const type of ["permission.asked", "permission.v2.asked"] as const) {
      const { replyPermission, approvals } = ask("supervised", true, { permission: "bash", patterns: ["./gradlew smartbuild"] }, type);
      expect(replyPermission).toHaveBeenCalledWith(
        { protocol: type === "permission.v2.asked" ? "v2" : "legacy", sessionId: "session-1", nativeId: "perm-1" },
        "reject",
      );
      expect(approvals.size).toBe(0);
    }
  });

  it("asks the user about other commands and about any command in an unguarded chat", () => {
    const other = ask("supervised", true, { permission: "bash", patterns: ["./gradlew test"] });
    expect(other.replyPermission).not.toHaveBeenCalled();
    expect(other.approvals.size).toBe(1);
    const unguarded = ask("supervised", false, { permission: "bash", patterns: ["./gradlew smartbuild"] });
    expect(unguarded.replyPermission).not.toHaveBeenCalled();
    expect(unguarded.approvals.size).toBe(1);
  });

  it("rejects before the full-access auto-allow if OpenCode still asks", () => {
    expect(ask("full", true, { permission: "bash", patterns: ["ant update.database"] }).replyPermission)
      .toHaveBeenCalledWith(expect.anything(), "reject");
    expect(ask("full", false, { permission: "bash", patterns: ["ant update.database"] }).replyPermission)
      .toHaveBeenCalledWith(expect.anything(), "once");
  });
});

describe("OpenCode 2 ERP build gate", () => {
  function fixture(refuses: boolean) {
    const output: AgentHarnessEvent[] = [];
    const emit = createAgentHarnessEmitter("opencode", "chat", { onEvent: (event) => output.push(event) }, "run", "turn", "/workspace");
    const requests: Array<{ method: string; path: string; body: unknown }> = [];
    const interactions = new OpenCode2Interactions(
      { request: async (method, path, body) => { requests.push({ method, path, body }); } },
      emit,
      new AcpSecretRedactor({}),
      () => { throw new Error("unexpected reply failure"); },
      refuses ? (command) => matchErpBuildCommand(command) !== null : undefined,
    );
    const approvals = () => output.filter((event) => event.type === "extension" && event.event.type === "approval");
    return { interactions, requests, approvals };
  }

  it("rejects a guarded shell permission for an ERP build command without emitting an approval", async () => {
    const { interactions, requests, approvals } = fixture(true);
    interactions.receive("permission.asked", {
      id: "perm_erp", sessionID: "ses_test", action: "shell", resources: ["cd /srv && ./gradlew update.database"],
    }, "ses_test");
    await interactions.drain();
    expect(requests).toEqual([{ method: "POST", path: "/api/session/ses_test/permission/perm_erp/reply", body: { decision: "reject" } }]);
    expect(approvals()).toHaveLength(0);
    interactions.close();
  });

  it("asks about other shell commands, other actions and every command in an unguarded chat", async () => {
    const guarded = fixture(true);
    guarded.interactions.receive("permission.asked", { id: "perm_test", sessionID: "ses_test", action: "shell", resources: ["./gradlew test"] }, "ses_test");
    guarded.interactions.receive("permission.asked", { id: "perm_edit", sessionID: "ses_test", action: "edit", resources: ["ant smartbuild"] }, "ses_test");
    expect(guarded.requests).toEqual([]);
    expect(guarded.approvals()).toHaveLength(2);
    guarded.interactions.close();

    const unguarded = fixture(false);
    unguarded.interactions.receive("permission.asked", { id: "perm_erp", sessionID: "ses_test", action: "shell", resources: ["ant smartbuild"] }, "ses_test");
    expect(unguarded.requests).toEqual([]);
    expect(unguarded.approvals()).toHaveLength(1);
    unguarded.interactions.close();
  });

  it("still rejects a malformed permission payload before the ERP check", () => {
    const { interactions } = fixture(true);
    expect(() => interactions.receive("permission.asked", {
      id: "perm_bad", sessionID: "ses_test", action: "shell", resources: ["x".repeat(8193)],
    }, "ses_test")).toThrow("Invalid OpenCode 2 permission payload.");
    interactions.close();
  });
});
