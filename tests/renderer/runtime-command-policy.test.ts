import { describe, expect, it } from "vitest";

import {
  BACKEND_PROFILE_DISCOVERY_REQUEST_TIMEOUT_MS,
  BACKEND_PROFILE_PROBE_REQUEST_TIMEOUT_MS,
  CONVERSATION_COMPACT_AND_SEND_REQUEST_TIMEOUT_MS,
  CONVERSATION_COMPACTION_REQUEST_TIMEOUT_MS,
  CONVERSATION_DETAIL_REQUEST_TIMEOUT_MS,
  GIT_MUTATION_REQUEST_TIMEOUT_MS,
  GIT_READ_OPERATION_TIMEOUT_MS,
  GIT_READ_REQUEST_TIMEOUT_MS,
  MESSAGE_SEND_REQUEST_TIMEOUT_MS,
  WORKSPACE_GIT_DISCOVERY_TIMEOUT_MS,
  WORKSPACE_GIT_REFRESH_REQUEST_TIMEOUT_MS,
} from "../../src/shared/runtime-command-timeouts";
import {
  publishesWorkspaceGitCompletion,
  runtimeCommandPolicy,
} from "../../src/renderer/src/utils/runtimeCommandPolicy";
import { commandRefreshesConversationDetail } from "../../src/renderer/src/lib/runtimeCommands";
import { CLI_TRANSCRIPT_READ_DEADLINE_MS } from "../../src/shared/cli-conversations";

describe("runtime command delivery policy", () => {
  it("keeps CLI previews and imports pending past the server's transcript read deadline", () => {
    for (const type of ["conversation.cli.preview", "conversation.cli.import"] as const) {
      expect(runtimeCommandPolicy(type).timeoutMs).toBeGreaterThanOrEqual(CLI_TRANSCRIPT_READ_DEADLINE_MS + 30_000);
    }
    expect(runtimeCommandPolicy("conversation.cli.preview").timeoutDelivery).toBe("rejected");
    expect(runtimeCommandPolicy("conversation.cli.import").timeoutDelivery).toBe("ambiguous");
  });
  it("keeps an update run pending through six bounded provider updates and settles its finish quickly", () => {
    expect(runtimeCommandPolicy("updates.run").timeoutMs).toBeGreaterThanOrEqual(30_000 + 6 * 5 * 60_000);
    expect(runtimeCommandPolicy("updates.run").timeoutDelivery).toBe("ambiguous");
    expect(runtimeCommandPolicy("updates.finish")).toEqual({ timeoutMs: 15_000, timeoutDelivery: "ambiguous" });
  });
  it("treats secret request answers as ambiguous mutations and the secret list as a retry-safe read", () => {
    expect(runtimeCommandPolicy("secret-request.decline")).toEqual({ timeoutMs: 15_000, timeoutDelivery: "ambiguous" });
    expect(runtimeCommandPolicy("secret-request.revoke")).toEqual({ timeoutMs: 15_000, timeoutDelivery: "ambiguous" });
    expect(runtimeCommandPolicy("secret-request.list")).toEqual({ timeoutMs: 15_000, timeoutDelivery: "rejected" });
  });
  it("classifies representative reads and idempotent refreshes as retry-safe", () => {
    expect(runtimeCommandPolicy("database.storage.get")).toEqual({
      timeoutMs: 15_000,
      timeoutDelivery: "rejected",
    });
    expect(runtimeCommandPolicy("conversation.detail.load")).toEqual({
      timeoutMs: CONVERSATION_DETAIL_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "rejected",
    });
    expect(runtimeCommandPolicy("duo.status")).toEqual({
      timeoutMs: 15_000,
      timeoutDelivery: "rejected",
    });
  });

  it("classifies representative mutations as ambiguous with their existing deadlines", () => {
    expect(runtimeCommandPolicy("message.send")).toEqual({
      timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "ambiguous",
    });
    expect(runtimeCommandPolicy("duo.prepare")).toEqual({
      timeoutMs: GIT_MUTATION_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "ambiguous",
    });
    expect(runtimeCommandPolicy("git.selection.revert")).toEqual({
      timeoutMs: GIT_MUTATION_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "ambiguous",
    });
    expect(runtimeCommandPolicy("terminal.input")).toEqual({
      timeoutMs: 15_000,
      timeoutDelivery: "ambiguous",
    });
  });

  it("keeps compact and send pending through compaction and send preparation without retrying it", () => {
    expect(runtimeCommandPolicy("conversation.compact-and-send")).toEqual({
      timeoutMs: CONVERSATION_COMPACT_AND_SEND_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "ambiguous",
    });
    expect(CONVERSATION_COMPACT_AND_SEND_REQUEST_TIMEOUT_MS).toBe(780_000);
    expect(runtimeCommandPolicy("conversation.compact-and-send").timeoutMs)
      .toBeGreaterThan(CONVERSATION_COMPACTION_REQUEST_TIMEOUT_MS);
    expect(runtimeCommandPolicy("conversation.compact").timeoutDelivery)
      .toBe(runtimeCommandPolicy("conversation.compact-and-send").timeoutDelivery);
  });

  it("refreshes packet summaries after draft context changes", () => {
    const targetConversationId = "22222222-2222-4222-8222-222222222222";
    expect(commandRefreshesConversationDetail({
      type: "conversation.context.create",
      payload: {
        sourceConversationId: "11111111-1111-4111-8111-111111111111",
        targetConversationId,
        sourceMessageIds: ["33333333-3333-4333-8333-333333333333"],
        acknowledgedWorkspaceDifference: false,
      },
    })).toBe(true);
    expect(commandRefreshesConversationDetail({
      type: "conversation.context.remove",
      payload: {
        packetId: "44444444-4444-4444-8444-444444444444",
        targetConversationId,
      },
    })).toBe(true);
  });

  it("identifies mutations with durable Git completion publication", () => {
    expect(publishesWorkspaceGitCompletion("git.branch.switch")).toBe(true);
    expect(publishesWorkspaceGitCompletion("git.selection.undo")).toBe(true);
    expect(publishesWorkspaceGitCompletion("git.selection.inspect")).toBe(false);
    expect(publishesWorkspaceGitCompletion("checkpoint.revert")).toBe(false);
  });

  it("keeps renderer deadlines beyond authoritative aggregate server bounds", () => {
    expect(GIT_READ_REQUEST_TIMEOUT_MS)
      .toBeGreaterThan(GIT_READ_OPERATION_TIMEOUT_MS);
    expect(WORKSPACE_GIT_REFRESH_REQUEST_TIMEOUT_MS)
      .toBeGreaterThan(WORKSPACE_GIT_DISCOVERY_TIMEOUT_MS);
  });

  it("keeps backend probes ambiguous and model discovery retry-safe within their server deadlines", () => {
    expect(runtimeCommandPolicy("backend.profile.probe")).toEqual({
      timeoutMs: BACKEND_PROFILE_PROBE_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "ambiguous",
    });
    expect(runtimeCommandPolicy("backend.profile.discover-models")).toEqual({
      timeoutMs: BACKEND_PROFILE_DISCOVERY_REQUEST_TIMEOUT_MS,
      timeoutDelivery: "rejected",
    });
  });
});
