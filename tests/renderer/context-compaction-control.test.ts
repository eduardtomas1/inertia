import { describe, expect, it, vi } from "vitest";

import { REPORT_PROVIDER_IDS } from "../../src/shared/issue-report";
import { explicitCompactionUnavailableReason } from "../../src/shared/provider";
import { contextCompactionControl } from "../../src/renderer/src/utils/contextCompactionControl";

const run = vi.fn();

type Chat = NonNullable<Parameters<typeof contextCompactionControl>[0]>;

function chat(overrides: Partial<Chat> = {}): Chat {
  return { providerId: "codex", providerSessionId: "session-1", status: "idle", archivedAt: null, ...overrides };
}

describe("contextCompactionControl", () => {
  it("offers compaction for exactly the providers that can compact a session on request", () => {
    const offered = REPORT_PROVIDER_IDS.filter((providerId) => contextCompactionControl(chat({ providerId }), null, run) !== null);
    expect(offered).toEqual(REPORT_PROVIDER_IDS.filter((providerId) => explicitCompactionUnavailableReason(providerId) === null));
    expect(offered).toEqual(expect.arrayContaining(["codex", "claude"]));
    for (const providerId of ["antigravity", "kimi", "grok"] as const) expect(offered).not.toContain(providerId);
  });

  it("offers nothing without a chat or for an archived chat", () => {
    expect(contextCompactionControl(null, null, run)).toBeNull();
    expect(contextCompactionControl(chat({ archivedAt: "2026-09-09T00:00:00.000Z" }), null, run)).toBeNull();
  });

  it("is ready for an idle chat with a provider session", () => {
    expect(contextCompactionControl(chat(), null, run)).toEqual({ state: "ready", reason: null, run });
    expect(contextCompactionControl(chat(), { state: "idle" }, run)?.state).toBe("ready");
  });

  it("reports a compaction in progress ahead of every other state", () => {
    expect(contextCompactionControl(chat({ status: "running" }), { state: "compacting" }, run))
      .toEqual({ state: "compacting", reason: null, run });
  });

  it("explains why compaction has to wait", () => {
    for (const status of ["running", "needs-input"] as const) {
      expect(contextCompactionControl(chat({ status }), null, run))
        .toEqual({ state: "blocked", reason: "Wait for the current provider turn to finish.", run });
    }
    expect(contextCompactionControl(chat({ providerSessionId: null }), null, run))
      .toEqual({ state: "blocked", reason: "Nothing to compact yet. Send a message first.", run });
  });
});
