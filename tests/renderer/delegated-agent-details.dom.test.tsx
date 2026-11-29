import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ConversationShell } from "../../src/shared/contracts";
import { useDetachedChatDetails } from "../../src/renderer/src/components/detached/useDetachedChatDetails";
import { usePaneDelegatedAgents, type PaneDelegatedAgentsInput } from "../../src/renderer/src/hooks/usePaneDelegatedAgents";
import { delegatedAgentSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";
import { EMPTY_RIGHT_PANEL_STATE, type RightPanelState } from "../../src/renderer/src/utils/rightPanelSurfaces";

const parent = "11111111-1111-4111-8111-111111111111";
const child = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const conversations = [
  { id: parent, delegatedFrom: null },
  { id: child, delegatedFrom: { parentConversationId: parent } },
] as ConversationShell[];

function paneInput(overrides: Partial<PaneDelegatedAgentsInput> = {}) {
  let panel: RightPanelState = EMPTY_RIGHT_PANEL_STATE;
  const updatePanel = vi.fn((update: (current: RightPanelState) => RightPanelState) => { panel = update(panel); });
  const openInMainView = vi.fn(() => true);
  const input = {
    paneOwner: "primary",
    parentConversationId: parent,
    layout: { panel: EMPTY_RIGHT_PANEL_STATE, activateSurface: vi.fn(), updatePanel },
    conversations,
    delegation: null,
    panelAvailable: true,
    visible: true,
    shared: { connection: { status: "online" }, request: vi.fn(async () => ({ type: "request.ok" })) },
    hostTools: { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() },
    openInMainView,
    ...overrides,
  } as unknown as PaneDelegatedAgentsInput;
  return { input, openInMainView, panel: () => panel };
}

describe("chat details source for the header card", () => {
  it("hands the card the snapshot shells and the pane's own opener", () => {
    const { input, openInMainView, panel } = paneInput();
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const details = hook.result.current.details!;
    expect(details.conversations).toBe(conversations);
    expect(details.openAgent).toBe(hook.result.current.openDelegatedAgent);
    act(() => { details.openAgent(child, "primary"); });
    expect(panel().activeSurfaceId).toBe(delegatedAgentSurface(child));
    act(() => { details.openAgent(child, "alternate"); });
    act(() => { details.openAgent(parent, "main"); });
    expect(openInMainView.mock.calls).toEqual([[child], [parent]]);
  });

  it("offers no lineage before the parent chat is saved", () => {
    const { input } = paneInput({ parentConversationId: null });
    expect(renderHook(() => usePaneDelegatedAgents(input)).result.current.details).toBeNull();
  });

  it("opens a child from a detached window in the main window, whatever the intent", () => {
    const openInMain = vi.fn();
    const hook = renderHook(() => useDetachedChatDetails(conversations, openInMain));
    hook.result.current!.openAgent(child, "primary");
    hook.result.current!.openAgent(child, "main");
    expect(openInMain.mock.calls).toEqual([
      [{ kind: "conversation", conversationId: child }],
      [{ kind: "conversation", conversationId: child }],
    ]);
    expect(renderHook(() => useDetachedChatDetails(undefined, openInMain)).result.current).toBeNull();
  });
});
