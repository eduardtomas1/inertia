// @inertia-test-suite portable
import { MAX_CONVERSATION_ATTACHMENT_STORE_OPERATION_BYTES } from "../../src/node/conversation-attachment-store-child";
import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import {
  isRuntimeWebSocketUrl,
  parseRuntimeWorkerCommand,
  parseRuntimeWorkerEvent,
} from "../../src/node/runtime-process-protocol";
import {
  builtInKimiClaudeBackendProfile,
  KIMI_CLAUDE_BUILTIN_PROFILE_ID,
} from "../../src/shared/claude-backend-profiles";
import { backendSecretReferenceForProfile } from "../../src/main/credential-vault";
import { privateConnectRuntimeGrantsFromProjectIds } from "../support/private-connect-grants";

const capabilityUrl = `ws://127.0.0.1:43210/runtime/${"a".repeat(43)}`;
const dataDirectory = resolve(tmpdir(), "inertia data");
const workspaceDirectory = resolve(tmpdir(), "inertia workspace");
const attachmentRoot = resolve(tmpdir(), "inertia attachments");
const packageSmokePdfInput = resolve(tmpdir(), "inertia package smoke.pdf");
const packageSmokePdfResult = resolve(tmpdir(), "inertia package smoke result.json");
const projectId = "11111111-1111-4111-8111-111111111111";
const conversationId = "22222222-2222-4222-8222-222222222222";
const browserIdentity = {
  conversationId,
  runId: "55555555-5555-4555-8555-555555555555",
  turnId: "66666666-6666-4666-8666-666666666666",
};
const runtimeGenerationId = "33333333-3333-4333-8333-333333333333:1";
const systemBootId = "test:44444444-4444-4444-8444-444444444444";

describe("runtime process protocol", () => {
  it("preserves only a valid trusted Windows terminal helper identity at startup", () => {
    const command = { type: "runtime.start", options: {
      dataDirectory, defaultWorkspacePath: workspaceDirectory, enableProviders: false,
      runtimeGenerationId, systemBootId,
      windowsTerminalAuthority: { path: "C:\\Inertia\\windows-runtime-job.exe", sha256: "a".repeat(64) },
    } };
    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    for (const authority of [
      { ...command.options.windowsTerminalAuthority, path: "relative.exe" },
      { ...command.options.windowsTerminalAuthority, sha256: "invalid" },
      { ...command.options.windowsTerminalAuthority, extra: true },
    ]) expect(parseRuntimeWorkerCommand({ ...command, options: {
      ...command.options, windowsTerminalAuthority: authority,
    } })).toBeNull();
  });

  it("strictly correlates bounded agent browser requests, cancellation, and results", () => {
    const requestId = crypto.randomUUID();
    const request = {
      type: "runtime.agent-browser-request" as const,
      requestId,
      identity: browserIdentity,
      command: { action: "click" as const, ref: "e7" },
    };
    expect(parseRuntimeWorkerEvent(request)).toEqual(request);
    expect(parseRuntimeWorkerEvent({ ...request, command: { ...request.command, x: 12 } }))
      .toEqual({ ...request, command: null });
    expect(parseRuntimeWorkerEvent({ ...request, command: undefined })).toEqual({ ...request, command: null });
    const { command: _command, ...withoutCommand } = request;
    expect(parseRuntimeWorkerEvent(withoutCommand)).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...withoutCommand, commands: request.command })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...request, requestId: "request" })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...request, identity: { ...browserIdentity, runId: "run" } })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...request, extra: true })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.agent-browser-cancel",
      requestId,
      identity: browserIdentity,
    })).toEqual({
      type: "runtime.agent-browser-cancel",
      requestId,
      identity: browserIdentity,
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.agent-browser-cancel",
      requestId,
      identity: { ...browserIdentity, conversationId: projectId },
      extra: true,
    })).toBeNull();

    const result = {
      type: "runtime.agent-browser-result" as const,
      requestId,
      result: { ok: false as const, code: "not-found" as const, message: "No page" },
    };
    expect(parseRuntimeWorkerCommand(result)).toEqual(result);
    expect(parseRuntimeWorkerCommand({
      ...result,
      result: { ...result.result, path: "/private/page.png" },
    })).toBeNull();
  });

  it("strictly binds update preparation and release messages", () => {
    const operationId = crypto.randomUUID();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.prepare-update",
      operationId,
      generation: 3,
    })).toEqual({
      type: "runtime.prepare-update",
      operationId,
      generation: 3,
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.prepare-update",
      operationId,
      generation: 0,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.release-update-preparation",
      operationId,
      generation: 3,
    })).toEqual({
      type: "runtime.release-update-preparation",
      operationId,
      generation: 3,
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.prepare-update-result",
      operationId,
      generation: 3,
      ready: true,
    })).toEqual({
      type: "runtime.prepare-update-result",
      operationId,
      generation: 3,
      ready: true,
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.prepare-update-result",
      operationId,
      generation: 3,
      ready: false,
      blocker: "provider-refresh",
    })).toEqual({
      type: "runtime.prepare-update-result",
      operationId,
      generation: 3,
      ready: false,
      blocker: "provider-refresh",
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.prepare-update-result",
      operationId,
      generation: 3,
      ready: false,
      blocker: "/private/user/path",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.release-update-preparation-result",
      operationId,
      generation: 3,
      released: true,
    })).toEqual({
      type: "runtime.release-update-preparation-result",
      operationId,
      generation: 3,
      released: true,
    });
  });

  it("bounds and correlates conversation attachment store messages", () => {
    const requestId = crypto.randomUUID();
    const request = {
      type: "runtime.conversation-attachment-store-request" as const,
      requestId,
      encodedOperation: JSON.stringify({ operation: "remove" }),
    };
    expect(parseRuntimeWorkerEvent(request)).toEqual(request);
    expect(parseRuntimeWorkerEvent({
      ...request,
      encodedOperation: "x".repeat(MAX_CONVERSATION_ATTACHMENT_STORE_OPERATION_BYTES + 1),
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.conversation-attachment-store-cancel",
      requestId,
    })).toEqual({
      type: "runtime.conversation-attachment-store-cancel",
      requestId,
    });

    const result = {
      type: "runtime.conversation-attachment-store-result" as const,
      requestId,
      ok: true as const,
      shutdownConfirmed: true as const,
      encodedReceipt: null,
    };
    expect(parseRuntimeWorkerCommand(result)).toEqual(result);
    expect(parseRuntimeWorkerCommand({
      ...result,
      shutdownConfirmed: false,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.conversation-attachment-store-result",
      requestId,
      ok: false,
      shutdownConfirmed: false,
      message: "Utility shutdown is unconfirmed.",
    })).toEqual({
      type: "runtime.conversation-attachment-store-result",
      requestId,
      ok: false,
      shutdownConfirmed: false,
      message: "Utility shutdown is unconfirmed.",
    });
  });

  it("accepts only strict correlated Private Connect requests and responses", () => {
    const requestId = crypto.randomUUID();
    const subject = {
      deviceId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      scopes: ["view"],
      projectIds: [projectId],
      grants: privateConnectRuntimeGrantsFromProjectIds([projectId]),
      grantVersion: 1,
      expiresAt: "2030-01-01T00:00:00.000Z",
    };
    const request = {
      type: "state.get",
      requestId,
    };
    const command = {
      type: "runtime.private-connect-request",
      requestId,
      subject,
      request,
    };
    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    const conditionalCommand = {
      ...command,
      request: { ...request, ifNoneMatch: "A".repeat(43) },
    };
    expect(parseRuntimeWorkerCommand(conditionalCommand)).toEqual(
      conditionalCommand,
    );
    expect(parseRuntimeWorkerCommand({
      ...command,
      request: { ...request, requestId: crypto.randomUUID() },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      sourcePath: "/Users/alice/secret",
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      request: {
        type: "prompt.send",
        requestId,
        deliveryId: crypto.randomUUID(),
        conversationId,
        content: "bypass prepare",
      },
    })).toBeNull();

    const promptRequest = {
      type: "prompt.send",
      requestId: crypto.randomUUID(),
      deliveryId: crypto.randomUUID(),
      conversationId,
      content: "prepare exactly",
    };
    const prepare = {
      type: "runtime.private-connect-prompt-prepare",
      operationId: crypto.randomUUID(),
      subject: { ...subject, scopes: ["view", "prompt"] },
      request: promptRequest,
    };
    expect(parseRuntimeWorkerCommand(prepare)).toEqual(prepare);
    expect(parseRuntimeWorkerCommand({
      ...prepare,
      request: { ...promptRequest, type: "state.get" },
    })).toBeNull();

    const event = {
      type: "runtime.private-connect-response",
      requestId,
      response: {
        type: "response",
        requestId,
        ok: false,
        code: "unavailable",
        message: "The local runtime is unavailable.",
      },
    };
    expect(parseRuntimeWorkerEvent(event)).toEqual(event);
    expect(parseRuntimeWorkerEvent({
      ...event,
      response: {
        ...event.response,
        requestId: crypto.randomUUID(),
      },
    })).toBeNull();
    const prepared = {
      type: "runtime.private-connect-prompt-result",
      operationId: prepare.operationId,
      requestId: promptRequest.requestId,
      phase: "prepare",
      preparationId: crypto.randomUUID(),
      response: null,
    };
    expect(parseRuntimeWorkerEvent(prepared)).toEqual(prepared);
    expect(parseRuntimeWorkerEvent({
      ...prepared,
      phase: "commit",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...prepared,
      response: {
        ...event.response,
        requestId: crypto.randomUUID(),
      },
    })).toBeNull();
    const commit = {
      type: "runtime.private-connect-prompt-commit",
      operationId: crypto.randomUUID(),
      preparationId: prepared.preparationId,
      subject: prepare.subject,
      request: promptRequest,
    };
    expect(parseRuntimeWorkerCommand(commit)).toEqual(commit);
    expect(parseRuntimeWorkerCommand({
      ...commit,
      preparationId: "not-a-preparation",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...prepared,
      phase: "commit",
      preparationId: null,
      response: {
        ...event.response,
        requestId: promptRequest.requestId,
      },
    })).toMatchObject({
      phase: "commit",
      preparationId: null,
    });
  });

  it("accepts only absolute bounded startup options", () => {
    expect(parseRuntimeWorkerCommand({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
      },
    })).toEqual({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
      },
    });
    const priorCleanupUnconfirmed = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
        priorRuntimeCleanupUnconfirmed: true,
      },
    } as const;
    expect(parseRuntimeWorkerCommand(priorCleanupUnconfirmed)).toEqual(
      priorCleanupUnconfirmed,
    );
    const legacyGenerationId =
      "77777777-7777-4777-8777-777777777777:4";
    const manualLegacyRecovery = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
        manuallyRetiredRuntimeGenerationIds: [legacyGenerationId],
      },
    } as const;
    expect(parseRuntimeWorkerCommand(manualLegacyRecovery)).toEqual(
      manualLegacyRecovery,
    );
    expect(parseRuntimeWorkerCommand({
      ...manualLegacyRecovery,
      options: {
        ...manualLegacyRecovery.options,
        confirmedTerminatedRuntimeGenerationIds: [legacyGenerationId],
      },
    })).toBeNull();
    const modernGenerationId =
      "88888888-8888-4888-8888-888888888888:5";
    const modernOperationId = crypto.randomUUID();
    const modernSnapshotDigest = "b".repeat(64);
    const manualModernRecovery = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
        runtimeProcessGuardianPath: resolve(tmpdir(), "guardian"),
        manualModernDarwinRecovery: {
          operationId: modernOperationId,
          snapshotDigest: modernSnapshotDigest,
          runtimeGenerationIds: [modernGenerationId],
        },
      },
    } as const;
    expect(parseRuntimeWorkerCommand(manualModernRecovery)).toEqual(
      manualModernRecovery,
    );
    expect(parseRuntimeWorkerCommand({
      ...manualModernRecovery,
      options: {
        ...manualModernRecovery.options,
        runtimeProcessGuardianPath: undefined,
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...manualModernRecovery,
      options: {
        ...manualModernRecovery.options,
        systemBootId: "unavailable",
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...manualModernRecovery,
      options: {
        ...manualModernRecovery.options,
        manualModernDarwinRecovery: {
          ...manualModernRecovery.options.manualModernDarwinRecovery,
          runtimeGenerationIds: [modernGenerationId, modernGenerationId],
        },
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...manualLegacyRecovery,
      options: {
        ...manualLegacyRecovery.options,
        manuallyRetiredRuntimeGenerationIds: [],
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...priorCleanupUnconfirmed,
      options: {
        ...priorCleanupUnconfirmed.options,
        priorRuntimeCleanupUnconfirmed: false,
      },
    })).toBeNull();
    const exitedGenerationId = "99999999-9999-4999-8999-999999999999:6";
    const exitedUnconfirmed = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
        exitedUnconfirmedRuntimeGenerationIds: [exitedGenerationId],
      },
    } as const;
    expect(parseRuntimeWorkerCommand(exitedUnconfirmed)).toEqual(exitedUnconfirmed);
    for (const exitedUnconfirmedRuntimeGenerationIds of [
      [],
      [exitedGenerationId, exitedGenerationId],
      [runtimeGenerationId],
      ["not-a-generation"],
    ]) {
      expect(parseRuntimeWorkerCommand({
        ...exitedUnconfirmed,
        options: { ...exitedUnconfirmed.options, exitedUnconfirmedRuntimeGenerationIds },
      })).toBeNull();
    }
    expect(parseRuntimeWorkerCommand({
      ...exitedUnconfirmed,
      options: {
        ...exitedUnconfirmed.options,
        confirmedTerminatedRuntimeGenerationIds: [exitedGenerationId],
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({ type: "runtime.start", options: { dataDirectory: "relative", defaultWorkspacePath: workspaceDirectory, enableProviders: false } })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: true,
        runtimeGenerationId,
        systemBootId,
        codexBinaryPath: resolve(tmpdir(), "Codex Ω", "codex.cmd"),
        attachmentRoot,
        agentSecretDirectory: resolve(tmpdir(), "inertia private"),
      },
    })).toEqual({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: true,
        runtimeGenerationId,
        systemBootId,
        codexBinaryPath: resolve(tmpdir(), "Codex Ω", "codex.cmd"),
        attachmentRoot,
        agentSecretDirectory: resolve(tmpdir(), "inertia private"),
      },
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: true,
        codexBinaryPath: "codex.cmd",
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({ type: "runtime.shutdown", unexpected: true })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.stopped-acknowledged",
    })).toEqual({ type: "runtime.stopped-acknowledged" });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.stopped-acknowledged",
      unexpected: true,
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.legacy-recovery-authority-consumed",
      retiredRuntimeGenerationId: legacyGenerationId,
      currentRuntimeGenerationId: runtimeGenerationId,
    })).toEqual({
      type: "runtime.legacy-recovery-authority-consumed",
      retiredRuntimeGenerationId: legacyGenerationId,
      currentRuntimeGenerationId: runtimeGenerationId,
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.legacy-recovery-authority-consumed",
      retiredRuntimeGenerationId: runtimeGenerationId,
      currentRuntimeGenerationId: runtimeGenerationId,
    })).toBeNull();
    const modernAcknowledgement = {
      type: "runtime.modern-darwin-recovery-authority-acknowledged",
      operationId: modernOperationId,
      snapshotDigest: modernSnapshotDigest,
      currentRuntimeGenerationId: runtimeGenerationId,
    } as const;
    expect(parseRuntimeWorkerEvent(modernAcknowledgement)).toEqual(
      modernAcknowledgement,
    );
    expect(parseRuntimeWorkerEvent({
      ...modernAcknowledgement,
      snapshotDigest: "B".repeat(64),
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...modernAcknowledgement,
      unexpected: true,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: true,
        attachmentRoot: "relative",
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: true,
        runtimeGenerationId,
        systemBootId,
        agentSecretDirectory: "relative",
      },
    })).toBeNull();
  });

  it("accepts only bounded completed system suspend intervals", () => {
    const command = {
      type: "runtime.record-system-suspend" as const,
      interval: {
        id: "11111111-1111-4111-8111-111111111111",
        suspendedAt: "2026-08-25T12:15:39.000Z",
        resumedAt: "2026-08-26T05:10:02.000Z",
      },
    };
    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    expect(parseRuntimeWorkerCommand({
      ...command,
      interval: { ...command.interval, id: "not-a-uuid" },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      interval: {
        ...command.interval,
        resumedAt: "2026-08-25T12:00:00.000Z",
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      unexpected: true,
    })).toBeNull();

    const result = {
      type: "runtime.system-suspend-result" as const,
      id: command.interval.id,
      recorded: true,
    };
    expect(parseRuntimeWorkerEvent(result)).toEqual(result);
    expect(parseRuntimeWorkerEvent({ ...result, recorded: false })).toEqual({
      ...result,
      recorded: false,
    });
    expect(parseRuntimeWorkerEvent({
      ...result,
      id: "not-a-uuid",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...result,
      recorded: "yes",
    })).toBeNull();
    const { recorded: _recorded, ...missingResult } = result;
    expect(parseRuntimeWorkerEvent(missingResult)).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...result,
      extra: true,
    })).toBeNull();
  });

  it("accepts only strict safe Kimi profiles in the private startup envelope", () => {
    const profile = builtInKimiClaudeBackendProfile(
      backendSecretReferenceForProfile(KIMI_CLAUDE_BUILTIN_PROFILE_ID),
    );
    const command = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: true,
        runtimeGenerationId,
        systemBootId,
        codexBinaryPath: resolve(tmpdir(), "Codex Ω", "codex.cmd"),
        kimiClaudeProfiles: [profile],
      },
    };

    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    expect(JSON.stringify(command)).not.toContain("api-key-value");
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        kimiClaudeProfiles: [{ ...profile, apiKey: "api-key-value" }],
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        kimiClaudeProfiles: [{ ...profile, baseUrl: "https://example.invalid/" }],
      },
    })).toBeNull();
  });

  it("accepts only absolute packaged PDF smoke paths in the private startup envelope", () => {
    const command = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
        packageSmokePdf: {
          inputPath: packageSmokePdfInput,
          resultPath: packageSmokePdfResult,
        },
      },
    };

    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        packageSmokePdf: {
          inputPath: "relative.pdf",
          resultPath: packageSmokePdfResult,
        },
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        packageSmokePdf: {
          inputPath: packageSmokePdfInput,
          resultPath: packageSmokePdfResult,
          unexpected: true,
        },
      },
    })).toBeNull();
  });

  it("strictly bounds the privileged recovery import fault envelope", () => {
    const command = {
      type: "runtime.start",
      options: {
        dataDirectory,
        defaultWorkspacePath: workspaceDirectory,
        enableProviders: false,
        runtimeGenerationId,
        systemBootId,
        recoveryImportFault: {
          phase: "after-staging-publish",
          markerPath: resolve(tmpdir(), "recovery-fault.marker"),
          stallMs: 30_000,
        },
      },
    } as const;
    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        recoveryImportFault: {
          ...command.options.recoveryImportFault,
          phase: "during-message-import",
        },
      },
    })).toMatchObject({
      options: { recoveryImportFault: { phase: "during-message-import" } },
    });
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        recoveryImportFault: {
          ...command.options.recoveryImportFault,
          markerPath: "relative.marker",
        },
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      ...command,
      options: {
        ...command.options,
        recoveryImportFault: {
          ...command.options.recoveryImportFault,
          stallMs: 30_001,
        },
      },
    })).toBeNull();
  });

  it("accepts only a loopback capability URL with the runtime token shape", () => {
    expect(isRuntimeWebSocketUrl(capabilityUrl)).toBe(true);
    expect(parseRuntimeWorkerEvent({ type: "runtime.ready", websocketUrl: capabilityUrl })).toEqual({ type: "runtime.ready", websocketUrl: capabilityUrl });
    expect(isRuntimeWebSocketUrl(`ws://localhost:43210/runtime/${"a".repeat(43)}`)).toBe(false);
    expect(isRuntimeWebSocketUrl(`ws://127.0.0.1:43210/runtime/${"a".repeat(42)}`)).toBe(false);
    expect(isRuntimeWebSocketUrl(`ws://127.0.0.1:43210/runtime/${"a".repeat(43)}?leak=1`)).toBe(false);
    expect(isRuntimeWebSocketUrl(`wss://127.0.0.1:43210/runtime/${"a".repeat(43)}`)).toBe(false);
    const recoveredReady = {
      type: "runtime.ready",
      websocketUrl: capabilityUrl,
      databaseRecovery: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        outcome: "restored",
        trigger: "primary-corrupt",
        restoredBackup: "inertia-20260101T000000000Z.sqlite",
        preservedCorruptPrimary: true,
        preservedDatabaseFamilyMembers: 1,
        invalidBackupsSkipped: 1,
        unsupportedBackupsSkipped: 0,
      },
    } as const;
    expect(parseRuntimeWorkerEvent(recoveredReady)).toEqual(recoveredReady);
    const orphanedFamilyReady = {
      ...recoveredReady,
      databaseRecovery: {
        ...recoveredReady.databaseRecovery,
        outcome: "created-empty",
        trigger: "primary-missing",
        restoredBackup: null,
        preservedCorruptPrimary: false,
        preservedDatabaseFamilyMembers: 2,
        invalidBackupsSkipped: 0,
      },
    } as const;
    expect(parseRuntimeWorkerEvent(orphanedFamilyReady))
      .toEqual(orphanedFamilyReady);
    expect(parseRuntimeWorkerEvent({
      ...recoveredReady,
      databaseRecovery: {
        ...recoveredReady.databaseRecovery,
        restoredBackup: "../outside.sqlite",
      },
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...recoveredReady,
      databaseRecovery: {
        ...recoveredReady.databaseRecovery,
        outcome: "healthy",
      },
    })).toBeNull();
  });

  it("accepts only scoped relative project-path requests and absolute resolutions", () => {
    const requestId = crypto.randomUUID();
    const command = {
      type: "runtime.resolve-project-path",
      requestId,
      request: {
        projectId,
        conversationId,
        relativePath: "src/index.ts",
        action: "open-externally",
      },
    };
    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    for (const relativePath of ["../secret", "/etc/passwd", "src/\0secret"]) {
      expect(parseRuntimeWorkerCommand({
        ...command,
        request: { ...command.request, relativePath },
      })).toBeNull();
    }
    expect(parseRuntimeWorkerEvent({
      type: "runtime.project-path-resolved",
      requestId,
      path: resolve(workspaceDirectory, "src/index.ts"),
    })).toEqual({
      type: "runtime.project-path-resolved",
      requestId,
      path: resolve(workspaceDirectory, "src/index.ts"),
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.project-path-resolved",
      requestId,
      path: "src/index.ts",
    })).toBeNull();
  });

  it("strictly bounds database recovery file operations and summaries", () => {
    const operationId = crypto.randomUUID();
    const generation = 3;
    const path = resolve(workspaceDirectory, "recovery.json");
    const command = {
      type: "runtime.database-recovery",
      operationId,
      generation,
      operation: "export",
      path,
    } as const;
    expect(parseRuntimeWorkerCommand(command)).toEqual(command);
    expect(parseRuntimeWorkerCommand({ ...command, includeAttachments: true })).toEqual({
      ...command,
      includeAttachments: true,
    });
    expect(parseRuntimeWorkerCommand({ ...command, includeAttachments: "yes" })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.database-recovery-cancel",
      operationId,
      generation,
      operation: "export",
    })).toEqual({
      type: "runtime.database-recovery-cancel",
      operationId,
      generation,
      operation: "export",
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.database-recovery-cancel",
      operationId,
      generation: generation + 1,
      operation: "export",
      extra: true,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({ ...command, path: "recovery.json" }))
      .toBeNull();
    expect(parseRuntimeWorkerCommand({ ...command, operation: "delete" }))
      .toBeNull();
    const importCommand = {
      ...command,
      operation: "import",
      targetDirectory: resolve(workspaceDirectory, "authorized recovery"),
    } as const;
    expect(parseRuntimeWorkerCommand(importCommand)).toEqual(importCommand);
    expect(parseRuntimeWorkerCommand({ ...command, operation: "import" }))
      .toBeNull();
    const imported = {
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "import",
      ok: true,
      summary: {
        projects: 2,
        conversations: 3,
        messages: 4,
        alreadyImported: false,
      },
    } as const;
    expect(parseRuntimeWorkerEvent(imported)).toEqual(imported);
    expect(parseRuntimeWorkerEvent({
      ...imported,
      summary: { ...imported.summary, attachments: 2, missingAttachments: 1 },
    })).toEqual({
      ...imported,
      summary: { ...imported.summary, attachments: 2, missingAttachments: 1 },
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "export",
      ok: true,
      summary: null,
      exportSummary: { includeAttachments: true, attachments: 3, missingAttachments: 1 },
    })).toEqual({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "export",
      ok: true,
      summary: null,
      exportSummary: { includeAttachments: true, attachments: 3, missingAttachments: 1 },
    });
    const withSkippedProfiles = { ...imported, summary: { ...imported.summary, skippedProfiles: 2 } };
    expect(parseRuntimeWorkerEvent(withSkippedProfiles)).toEqual(withSkippedProfiles);
    expect(parseRuntimeWorkerEvent({
      ...imported,
      summary: { ...imported.summary, skippedProfiles: "2" },
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...imported,
      operation: "export",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...imported,
      summary: { ...imported.summary, messages: -1 },
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "export",
      ok: true,
      summary: null,
    })).toEqual({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "export",
      ok: true,
      summary: null,
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "import",
      ok: true,
      summary: null,
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "export",
      ok: false,
      cancelled: true,
      message: "The recovery export was cancelled.",
    })).toEqual({
      type: "runtime.database-recovery-result",
      operationId,
      generation,
      operation: "export",
      ok: false,
      cancelled: true,
      message: "The recovery export was cancelled.",
    });
  });

  it("rejects malformed and oversized worker diagnostics", () => {
    expect(parseRuntimeWorkerEvent({ type: "runtime.startup-failed", message: "The local runtime could not start." })).toEqual({
      type: "runtime.startup-failed",
      message: "The local runtime could not start.",
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.startup-failed",
      message: "Runtime startup is blocked because prior process cleanup remains unconfirmed.",
      blockerCode: "prior-runtime-cleanup-unconfirmed",
    })).toEqual({
      type: "runtime.startup-failed",
      message: "Runtime startup is blocked because prior process cleanup remains unconfirmed.",
      blockerCode: "prior-runtime-cleanup-unconfirmed",
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.startup-failed",
      message: "prompt=TOP_SECRET /mnt/customer/roadmap.txt",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({ type: "runtime.startup-failed", message: "x".repeat(1001) })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.restart-requested",
      reason: "owned-process-tainted",
    })).toEqual({
      type: "runtime.restart-requested",
      reason: "owned-process-tainted",
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.restart-requested",
      reason: "provider-secret-detail",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.restart-requested",
      reason: "owned-process-tainted",
      detail: "untrusted",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({ type: "runtime.shutdown-unconfirmed" })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      type: "runtime.shutdown-unconfirmed",
      reason: "runtime-close-deadline",
    })).toEqual({
      type: "runtime.shutdown-unconfirmed",
      reason: "runtime-close-deadline",
    });
    expect(parseRuntimeWorkerEvent({
      type: "runtime.shutdown-unconfirmed",
      reason: "provider-output",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({ type: "runtime.shutdown-unconfirmed", extra: true })).toBeNull();
    expect(parseRuntimeWorkerEvent({ type: "runtime.stopped", extra: true })).toBeNull();
  });

  it("strictly validates credential broker requests and correlated results", () => {
    const requestId = crypto.randomUUID();
    const secretReference = `secret:backend:${"a".repeat(64)}`;
    const request = {
      type: "runtime.credential-request",
      requestId,
      operation: "resolve",
      secretReference,
    };
    expect(parseRuntimeWorkerEvent(request)).toEqual(request);
    expect(parseRuntimeWorkerEvent({ ...request, operation: "read" })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...request, secretReference: "plaintext-secret" })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...request, unexpected: true })).toBeNull();

    expect(parseRuntimeWorkerCommand({
      type: "runtime.credential-result",
      requestId,
      operation: "resolve",
      ok: true,
      secret: "launch-only-secret",
    })).toEqual({
      type: "runtime.credential-result",
      requestId,
      operation: "resolve",
      ok: true,
      secret: "launch-only-secret",
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.credential-result",
      requestId,
      operation: "resolve",
      ok: true,
      secret: "x".repeat(16_385),
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.credential-result",
      requestId,
      operation: "status",
      ok: true,
      hasSecret: true,
      credentialGeneration: "generation:test",
    })).toMatchObject({
      operation: "status",
      hasSecret: true,
      credentialGeneration: "generation:test",
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.credential-result",
      requestId,
      operation: "status",
      ok: true,
      hasSecret: true,
      credentialGeneration: "bad generation",
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.credential-result",
      requestId,
      operation: "clear",
      ok: false,
      code: "unavailable",
      message: "Secure credential storage is unavailable.",
    })).toMatchObject({ ok: false, operation: "clear" });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.credential-result",
      requestId,
      operation: "forget",
      ok: true,
      removed: true,
    })).toMatchObject({ ok: true, operation: "forget", removed: true });
  });

  it("strictly validates secure-file requests and correlated results", () => {
    const requestId = crypto.randomUUID();
    const request = {
      type: "runtime.secure-file-request",
      requestId,
      operation: "read",
      root: workspaceDirectory,
      rootIdentity: { dev: "1", ino: "2" },
      parentIdentities: [],
      targetIdentity: { dev: "1", ino: "3" },
      path: "README.md",
      maxBytes: 1024,
    };
    expect(parseRuntimeWorkerEvent(request)).toEqual(request);
    expect(parseRuntimeWorkerEvent({
      ...request,
      path: "../outside.txt",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...request,
      parentIdentities: [{ dev: "1", ino: "4" }],
    })).toBeNull();
    const recoveryRequest = {
      type: "runtime.secure-file-request",
      requestId,
      operation: "recover",
      root: workspaceDirectory,
      rootIdentity: { dev: "1", ino: "2" },
      parentIdentities: [],
      path: "README.md",
    };
    expect(parseRuntimeWorkerEvent(recoveryRequest)).toEqual(recoveryRequest);
    expect(parseRuntimeWorkerEvent({
      ...recoveryRequest,
      targetIdentity: { dev: "1", ino: "3" },
    })).toBeNull();

    const metadata = {
      digest: "a".repeat(64),
      size: 4,
      modifiedAt: "2026-07-29T10:00:00.000Z",
      mode: 0o600,
    };
    expect(parseRuntimeWorkerCommand({
      type: "runtime.secure-file-result",
      requestId,
      result: {
        ok: true,
        operation: "read",
        contentBase64: Buffer.from("test").toString("base64"),
        metadata,
      },
    })).toMatchObject({
      type: "runtime.secure-file-result",
      requestId,
      result: { ok: true, operation: "read", metadata },
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.secure-file-result",
      requestId,
      result: {
        ok: true,
        operation: "read",
        contentBase64: Buffer.from("short").toString("base64"),
        metadata,
      },
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.secure-file-result",
      requestId,
      result: {
        ok: false,
        code: "unsafe",
        message: "The workspace identity changed.",
      },
    })).toMatchObject({
      result: { ok: false, code: "unsafe" },
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.secure-file-result",
      requestId,
      result: { ok: true, operation: "recover" },
    })).toMatchObject({
      result: { ok: true, operation: "recover" },
    });
  });

  it("strictly validates opaque attachment requests and trusted descriptors", () => {
    const requestId = crypto.randomUUID();
    const attachmentId = crypto.randomUUID();
    const handoffId = crypto.randomUUID();
    const request = {
      type: "runtime.attachment-request",
      requestId,
      attachmentId,
      handoffId,
    };
    const attachment = {
      id: attachmentId,
      name: "preview.png",
      path: resolve(attachmentRoot, `${attachmentId}.png`),
      mimeType: "image/png",
      size: 8,
      digest: "a".repeat(64),
    };
    expect(parseRuntimeWorkerEvent(request)).toEqual(request);
    expect(parseRuntimeWorkerEvent({
      ...request,
      attachmentId: "../outside.png",
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({ ...request, path: "/tmp/untrusted" }))
      .toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-result",
      requestId,
      ok: true,
      attachment,
    })).toEqual({
      type: "runtime.attachment-result",
      requestId,
      ok: true,
      attachment,
    });
    for (const tampered of [
      { ...attachment, path: "relative.png" },
      { ...attachment, mimeType: "image/svg+xml" },
      { ...attachment, size: 0 },
      { ...attachment, digest: "not-a-digest" },
      { ...attachment, extra: true },
    ]) {
      expect(parseRuntimeWorkerCommand({
        type: "runtime.attachment-result",
        requestId,
        ok: true,
        attachment: tampered,
      })).toBeNull();
    }
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-result",
      requestId,
      ok: false,
      code: "not-found",
      message: "The attachment capability is unavailable.",
    })).toMatchObject({ ok: false, code: "not-found" });

    const releaseRequest = {
      type: "runtime.attachment-release-request",
      requestId,
      attachmentId,
    };
    expect(parseRuntimeWorkerEvent(releaseRequest)).toEqual(releaseRequest);
    expect(parseRuntimeWorkerEvent({
      ...releaseRequest,
      path: attachment.path,
    })).toBeNull();
    expect(parseRuntimeWorkerEvent({
      ...releaseRequest,
      attachmentId: "not-an-opaque-capability",
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-release-result",
      requestId,
      ok: true,
      released: true,
    })).toEqual({
      type: "runtime.attachment-release-result",
      requestId,
      ok: true,
      released: true,
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-release-result",
      requestId,
      ok: true,
      released: true,
      path: attachment.path,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-release-result",
      requestId,
      ok: false,
      code: "unavailable",
      message: "Secure attachment storage is unavailable.",
    })).toMatchObject({
      type: "runtime.attachment-release-result",
      ok: false,
      code: "unavailable",
    });

    const cleanupRequest = {
      type: "runtime.attachment-cleanup-request",
      requestId,
      attachmentId,
    };
    expect(parseRuntimeWorkerEvent(cleanupRequest)).toEqual(cleanupRequest);
    expect(parseRuntimeWorkerEvent({
      ...cleanupRequest,
      mode: "force",
    })).toBeNull();

    const relinquishRequest = {
      type: "runtime.attachment-relinquish-request",
      requestId,
      attachmentId,
    };
    expect(parseRuntimeWorkerEvent(relinquishRequest))
      .toEqual(relinquishRequest);
    expect(parseRuntimeWorkerEvent({
      ...relinquishRequest,
      path: attachment.path,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-relinquish-result",
      requestId,
      ok: true,
      relinquished: true,
    })).toEqual({
      type: "runtime.attachment-relinquish-result",
      requestId,
      ok: true,
      relinquished: true,
    });
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-relinquish-result",
      requestId,
      ok: true,
      relinquished: true,
      released: true,
    })).toBeNull();
    expect(parseRuntimeWorkerCommand({
      type: "runtime.attachment-relinquish-result",
      requestId,
      ok: false,
      code: "invalid",
      message: "The attachment request identifier was already used.",
    })).toMatchObject({
      type: "runtime.attachment-relinquish-result",
      ok: false,
      code: "invalid",
    });
  });
});
