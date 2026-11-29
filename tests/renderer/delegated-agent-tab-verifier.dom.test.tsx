import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ServerEvent } from "../../src/shared/contracts";
import { useDelegatedAgentTabVerifier } from "../../src/renderer/src/hooks/useDelegatedAgentTabVerifier";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { delegatedAgentSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";
import type { RightPanelState } from "../../src/renderer/src/utils/rightPanelSurfaces";

const live = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const archived = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const deleted = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const panel: RightPanelState = {
  isOpen: true,
  surfaces: ["changes", delegatedAgentSurface(live), delegatedAgentSurface(archived), delegatedAgentSurface(deleted)],
  activeSurfaceId: "changes",
};

function result(conversationId: string): ServerEvent {
  const base = { type: "request.result", requestId: "load" };
  if (conversationId === deleted) return { ...base, result: { kind: "conversation.detail", conversationId, state: "deleted" } } as unknown as ServerEvent;
  return { ...base, result: {
    kind: "conversation.detail", conversationId, state: "ready",
    detail: { conversation: { id: conversationId, title: "Archived audit", archivedAt: "2026-11-29T09:00:00.000Z" } },
  } } as unknown as ServerEvent;
}

describe("delegated agent tab verifier", () => {
  it("reads unknown tabs without subscribing, names archived ones and drops deleted ones", async () => {
    const request = vi.fn(async (command: CommandWithoutId) =>
      result(command.type === "conversation.detail.load" ? command.payload.conversationId : ""));
    const drop = vi.fn();
    const hook = renderHook(() => useDelegatedAgentTabVerifier({
      panel, isKnown: (id) => id === live, request, online: true, drop,
    }));
    await waitFor(() => expect(hook.result.current.get(archived)).toEqual({ id: archived, title: "Archived audit" }));
    expect(drop).toHaveBeenCalledExactlyOnceWith(deleted);
    expect(request.mock.calls.map(([command]) => command)).toEqual([
      { type: "conversation.detail.load", payload: { conversationId: archived, subscribe: false } },
      { type: "conversation.detail.load", payload: { conversationId: deleted, subscribe: false } },
    ]);
    hook.rerender();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("waits until the runtime is online", () => {
    const request = vi.fn();
    renderHook(() => useDelegatedAgentTabVerifier({ panel, isKnown: () => false, request, online: false, drop: vi.fn() }));
    expect(request).not.toHaveBeenCalled();
  });

  it("tries again after a failed read", async () => {
    let attempts = 0;
    const request = vi.fn(async (command: CommandWithoutId) => {
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
      return result(command.type === "conversation.detail.load" ? command.payload.conversationId : "");
    });
    const single: RightPanelState = { isOpen: true, surfaces: [delegatedAgentSurface(archived)], activeSurfaceId: null };
    const hook = renderHook(({ online }: { online: boolean }) => useDelegatedAgentTabVerifier({
      panel: single, isKnown: () => false, request, online, drop: vi.fn(),
    }), { initialProps: { online: true } });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    hook.rerender({ online: false });
    hook.rerender({ online: true });
    await waitFor(() => expect(hook.result.current.has(archived)).toBe(true));
  });
});
