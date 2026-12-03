import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ConversationShell, ServerEvent } from "../../src/shared/contracts";
import {
  DETACHED_PANEL_UNAVAILABLE_REASON,
  useDetachedChatDetails,
} from "../../src/renderer/src/components/detached/useDetachedChatDetails";
import { setDelegatedAgentOpenTarget } from "../../src/renderer/src/components/orchestration/delegated-agent-open-target";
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
    shared: { connection: { status: "online" }, request: vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "verify" })) },
    hostTools: { openTurnDiff: vi.fn(), compareTurnArtifacts: vi.fn(), openTurnFile: vi.fn() },
    openInMainView,
    ...overrides,
  } as unknown as PaneDelegatedAgentsInput;
  return { input, openInMainView, panel: () => panel };
}

describe("chat details source for the header card", () => {
  it("hands the card the snapshot shells, the delegation, the task runner and the pane's own opener, with every command allowed", () => {
    const delegation = { asParent: null, asChild: null };
    const run = vi.fn();
    const { input, openInMainView, panel } = paneInput({ delegation, run } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const details = hook.result.current.details!;
    expect(details.conversations).toBe(conversations);
    expect(details.openAgent).toBe(hook.result.current.openDelegatedAgent);
    expect(details.delegation).toBe(delegation);
    expect(details.run).toBe(run);
    expect(details.panelUnavailableReason).toBeUndefined();
    expect(details.allowedDelegationCommands).toBeUndefined();
    expect(hook.result.current.opener.openAgent).toBe(hook.result.current.openDelegatedAgent);
    act(() => { details.openAgent(child, "primary"); });
    expect(panel().activeSurfaceId).toBe(delegatedAgentSurface(child));
    act(() => { details.openAgent(child, "alternate"); });
    act(() => { details.openAgent(parent, "main"); });
    expect(openInMainView.mock.calls).toEqual([[child], [parent]]);
  });

  it("names an archived child's tab from the snapshot without reading its detail", async () => {
    const archived = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const request = vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "verify" }));
    const panel = { isOpen: true, surfaces: [delegatedAgentSurface(archived)], activeSurfaceId: delegatedAgentSurface(archived) };
    const { input } = paneInput({
      layout: { panel, activateSurface: vi.fn(), closeSurface: vi.fn(), updatePanel: vi.fn() },
      archivedChildren: [{
        id: archived, projectId: "p", title: "Archived audit", providerId: "codex", modelLabel: null,
        createdAt: "2026-11-29T08:00:00.000Z", archivedAt: "2026-11-29T09:00:00.000Z",
        delegatedFrom: { parentConversationId: parent },
        latestTurn: { status: "completed", startedAt: "2026-11-29T08:00:00.000Z", completedAt: "2026-11-29T08:10:00.000Z" },
      }],
      shared: { connection: { status: "online" }, request },
    } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const tools = hook.result.current.decorateTools({ panel: { surfaces: panel.surfaces, activeSurface: null, visible: true } } as never)!;
    expect(tools.panel.delegatedAgents?.resolve(archived)).toMatchObject({ id: archived, title: "Archived audit" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(request).not.toHaveBeenCalled();
    expect(input.layout.updatePanel).not.toHaveBeenCalled();
  });

  it("opens an archived child and an archived grandchild in the parent's panel from archived lineage alone", () => {
    const archivedChild = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const archivedGrandchild = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const archived = (id: string, parentConversationId: string) => ({
      id, projectId: "p", title: id, providerId: "codex", modelLabel: null,
      createdAt: "2026-11-29T08:00:00.000Z", archivedAt: "2026-11-29T09:00:00.000Z",
      delegatedFrom: { parentConversationId }, latestTurn: null,
    });
    const { input, openInMainView, panel } = paneInput({
      archivedChildren: [archived(archivedChild, parent), archived(archivedGrandchild, archivedChild)],
    } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    let opened = false;
    act(() => { opened = hook.result.current.openDelegatedAgent(archivedGrandchild, "panel"); });
    expect(opened).toBe(true);
    expect(panel().activeSurfaceId).toBe(delegatedAgentSurface(archivedGrandchild));
    act(() => { opened = hook.result.current.openDelegatedAgent(archivedChild, "panel"); });
    expect(panel().activeSurfaceId).toBe(delegatedAgentSurface(archivedChild));
    expect(openInMainView).not.toHaveBeenCalled();
  });

  it("keeps an agent tab when the main view refuses the handoff and offers no handoff for an archived child", () => {
    const archived = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const closeSurface = vi.fn();
    const panel = { isOpen: true, surfaces: [delegatedAgentSurface(child), delegatedAgentSurface(archived)], activeSurfaceId: delegatedAgentSurface(child) };
    const openInMainView = vi.fn(() => false);
    const { input } = paneInput({
      layout: { panel, activateSurface: vi.fn(), closeSurface, updatePanel: vi.fn() },
      openInMainView,
      archivedChildren: [{
        id: archived, projectId: "p", title: "Archived audit", providerId: "codex", modelLabel: null,
        createdAt: "2026-11-29T08:00:00.000Z", archivedAt: "2026-11-29T09:00:00.000Z",
        delegatedFrom: { parentConversationId: parent }, latestTurn: null,
      }],
    } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const agents = hook.result.current.decorateTools({ panel: { surfaces: panel.surfaces, activeSurface: null, visible: true } } as never)!.panel.delegatedAgents!;
    expect(agents.canOpenInMainView?.(child)).toBe(true);
    expect(agents.canOpenInMainView?.(archived)).toBe(false);
    agents.onOpenInMainView(child);
    expect(openInMainView).toHaveBeenCalledExactlyOnceWith(child);
    expect(closeSurface).not.toHaveBeenCalled();
    openInMainView.mockReturnValue(true);
    agents.onOpenInMainView(child);
    expect(closeSurface).toHaveBeenCalledExactlyOnceWith(delegatedAgentSurface(child));
  });

  it("hands the card the archived children and opens an archived child in the panel even when agents open in the main view", () => {
    const archived = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const archivedChildren = [{
      id: archived, projectId: "p", title: "Archived audit", providerId: "codex" as const, modelLabel: null,
      createdAt: "2026-11-29T08:00:00.000Z", archivedAt: "2026-11-29T09:00:00.000Z",
      delegatedFrom: { parentConversationId: parent }, latestTurn: null,
    }];
    setDelegatedAgentOpenTarget("main");
    const { input, openInMainView, panel } = paneInput({ archivedChildren } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    expect(hook.result.current.details?.archivedChildren).toBe(archivedChildren);
    let opened = false;
    act(() => { opened = hook.result.current.openConversation(archived); });
    expect(opened).toBe(true);
    expect(panel().activeSurfaceId).toBe(delegatedAgentSurface(archived));
    expect(openInMainView).not.toHaveBeenCalled();
    act(() => { hook.result.current.openConversation(child); });
    expect(openInMainView).toHaveBeenCalledExactlyOnceWith(child);
    setDelegatedAgentOpenTarget("panel");
    const detached = renderHook(() => useDetachedChatDetails(conversations, null, vi.fn(), vi.fn(), archivedChildren));
    expect(detached.result.current.details?.archivedChildren).toBe(archivedChildren);
  });

  it("resolves agent tabs, known children and main-view handoffs from one index instead of scanning the shells", () => {
    const scans = { count: 0 };
    class CountingShells<T> extends Array<T> {
      override find(...args: Parameters<T[]["find"]>): T | undefined {
        scans.count += 1;
        return super.find(...(args as [never]));
      }
      override some(...args: Parameters<T[]["some"]>): boolean {
        scans.count += 1;
        return super.some(...(args as [never]));
      }
    }
    const many = Array.from({ length: 40 }, (_, index) => ({
      id: `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
      title: `Agent ${index}`,
      delegatedFrom: { parentConversationId: parent },
    }));
    const shells = CountingShells.from([{ id: parent, delegatedFrom: null }, ...many]) as unknown as ConversationShell[];
    const panel = { isOpen: true, surfaces: many.map(({ id }) => delegatedAgentSurface(id)), activeSurfaceId: null };
    const { input } = paneInput({ conversations: shells, layout: { panel, activateSurface: vi.fn(), closeSurface: vi.fn(), updatePanel: vi.fn() } } as never);
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    const agents = hook.result.current.decorateTools({ panel: { surfaces: panel.surfaces, activeSurface: null, visible: true } } as never)!.panel.delegatedAgents!;
    scans.count = 0;
    for (let pass = 0; pass < 3; pass += 1) {
      for (const { id, title } of many) {
        expect(agents.resolve(id)?.title).toBe(title);
        expect(agents.canOpenInMainView?.(id)).toBe(true);
      }
    }
    hook.rerender();
    expect(scans.count).toBe(0);
  });

  it("offers no lineage before the parent chat is saved", () => {
    const { input } = paneInput({ parentConversationId: null });
    expect(renderHook(() => usePaneDelegatedAgents(input)).result.current.details).toBeNull();
  });

  it("follows the Open agents in setting for transcript links", () => {
    const { input, openInMainView, panel } = paneInput();
    setDelegatedAgentOpenTarget("main");
    const hook = renderHook(() => usePaneDelegatedAgents(input));
    act(() => { hook.result.current.openConversation(child); });
    expect(openInMainView).toHaveBeenCalledExactlyOnceWith(child);
    expect(panel().surfaces).toEqual([]);
    setDelegatedAgentOpenTarget("panel");
  });

  it("gives a detached window a card that opens chats in the main window and only the task commands it may send", () => {
    const openInMain = vi.fn();
    const run = vi.fn();
    const delegation = { asParent: null, asChild: null } as never;
    const hook = renderHook(() => useDetachedChatDetails(conversations, delegation, run, openInMain));
    const { details, opener } = hook.result.current;
    expect(details).toMatchObject({ conversations, delegation, run, panelUnavailableReason: DETACHED_PANEL_UNAVAILABLE_REASON });
    expect(details?.allowedDelegationCommands).toEqual([
      "delegation.task.read",
      "delegation.task.cancel",
      "delegation.delivery.send",
      "delegation.delivery.dismiss",
      "delegation.wake.set",
      "agent.subagent.stop",
      "observed-child.read",
    ]);
    expect(opener.panelUnavailableReason).toBe("Open this chat in the main window to open its agents in the side panel.");
    details!.openAgent(child, "main");
    opener.openAgent(child, "main");
    opener.openAgent(child, "primary");
    expect(openInMain.mock.calls).toEqual([
      [{ kind: "conversation", conversationId: child, asMainChat: true }],
      [{ kind: "conversation", conversationId: child, asMainChat: true }],
      [{ kind: "conversation", conversationId: child }],
    ]);
    expect(renderHook(() => useDetachedChatDetails(undefined, null, run, openInMain)).result.current.details).toBeNull();
  });
});
