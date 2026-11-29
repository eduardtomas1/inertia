import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { availableDelegatedAgentTarget } from "../../src/renderer/src/components/orchestration/delegated-agent-open-target";
import { takeDelegatedAgentComposerFocus } from "../../src/renderer/src/components/delegated-agents/delegatedAgentFocus";
import {
  isDelegatedDescendantOf,
  useDelegatedAgentOpener,
  type DelegatedAgentOpenerInput,
} from "../../src/renderer/src/hooks/useDelegatedAgentOpener";
import { EMPTY_RIGHT_PANEL_STATE, type RightPanelState } from "../../src/renderer/src/utils/rightPanelSurfaces";
import { delegatedAgentSurface } from "../../src/renderer/src/utils/delegatedAgentPanel";

const parent = "11111111-1111-4111-8111-111111111111";
const child = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const stranger = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function setup(overrides: Partial<DelegatedAgentOpenerInput> = {}) {
  const updates: RightPanelState[] = [];
  let state: RightPanelState = overrides.panel ?? EMPTY_RIGHT_PANEL_STATE;
  const updatePanel = vi.fn((update: (current: RightPanelState) => RightPanelState) => {
    state = update(state);
    updates.push(state);
  });
  const openInMainView = vi.fn((_conversationId: string) => true);
  const input: DelegatedAgentOpenerInput = {
    parentConversationId: parent,
    panel: EMPTY_RIGHT_PANEL_STATE,
    actions: { updatePanel },
    conversations: [
      { id: parent, delegatedFrom: null },
      { id: child, delegatedFrom: { parentConversationId: parent } },
      { id: stranger, delegatedFrom: null },
    ],
    panelAvailable: true,
    openInMainView,
    ...overrides,
  };
  const hook = renderHook((props: DelegatedAgentOpenerInput) => useDelegatedAgentOpener(props), { initialProps: input });
  const openedPanels = () => updates.filter((next) => next.activeSurfaceId?.startsWith("agent:"));
  return { hook, input, updates, updatePanel, openedPanels, openInMainView };
}

describe("delegated agent opener", () => {
  it("maps intents onto the side panel and main view preference", () => {
    expect(availableDelegatedAgentTarget("primary", "panel", false)).toBe("panel");
    expect(availableDelegatedAgentTarget("alternate", "panel", false)).toBe("main");
    expect(availableDelegatedAgentTarget("primary", "main", false)).toBe("main");
    expect(availableDelegatedAgentTarget("alternate", "main", false)).toBe("panel");
    expect(availableDelegatedAgentTarget("panel", "main", false)).toBe("panel");
    expect(availableDelegatedAgentTarget("main", "panel", false)).toBe("main");
  });

  it("opens a child in the parent's side panel without navigating the parent away", () => {
    const { hook, updates, openInMainView } = setup();
    act(() => { hook.result.current(child, "primary"); });
    expect(updates).toEqual([{ isOpen: true, surfaces: [delegatedAgentSurface(child)], activeSurfaceId: delegatedAgentSurface(child) }]);
    expect(openInMainView).not.toHaveBeenCalled();
    expect(takeDelegatedAgentComposerFocus(child, "secondary:" + parent)).toBe(false);
    expect(takeDelegatedAgentComposerFocus(child, "primary:" + parent)).toBe(true);
    expect(takeDelegatedAgentComposerFocus(child, "primary:" + parent)).toBe(false);
  });

  it("opens the child in the main view for the alternate intent or the main view preference", () => {
    const { hook, input, updatePanel, openInMainView } = setup();
    act(() => { hook.result.current(child, "alternate"); });
    expect(openInMainView).toHaveBeenCalledExactlyOnceWith(child);
    hook.rerender({ ...input, preferredTarget: "main" });
    act(() => { hook.result.current(child, "primary"); });
    expect(openInMainView).toHaveBeenCalledTimes(2);
    expect(updatePanel).not.toHaveBeenCalled();
  });

  it("hosts any delegated descendant of the parent in its panel, following the lineage chain", () => {
    const grandchild = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const { hook, updates, openInMainView } = setup({
      conversations: [
        { id: parent, delegatedFrom: null },
        { id: child, delegatedFrom: { parentConversationId: parent } },
        { id: grandchild, delegatedFrom: { parentConversationId: child } },
      ],
    });
    act(() => { hook.result.current(grandchild, "primary"); });
    expect(openInMainView).not.toHaveBeenCalled();
    expect(updates.at(-1)?.activeSurfaceId).toBe(delegatedAgentSurface(grandchild));
  });

  it("sends a chat whose lineage loops or leaves the parent to the main view", () => {
    const a = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const b = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const { hook, updatePanel, openInMainView } = setup({
      conversations: [
        { id: parent, delegatedFrom: null },
        { id: a, delegatedFrom: { parentConversationId: b } },
        { id: b, delegatedFrom: { parentConversationId: a } },
        { id: stranger, delegatedFrom: { parentConversationId: "ffffffff-ffff-4fff-8fff-ffffffffffff" } },
      ],
    });
    act(() => { hook.result.current(a, "panel"); });
    act(() => { hook.result.current(stranger, "panel"); });
    expect(updatePanel).not.toHaveBeenCalled();
    expect(openInMainView.mock.calls).toEqual([[a], [stranger]]);
  });

  it("hosts a descendant at most 16 lineage edges away and rejects a cycle that runs through the parent", () => {
    const chainOf = (length: number) => Array.from({ length }, (_, index) => `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`);
    const lineage = (ids: string[]) => ids.map((id, index) => ({ id, delegatedFrom: { parentConversationId: index === 0 ? parent : ids[index - 1]! } }));
    expect(isDelegatedDescendantOf(chainOf(16).at(-1)!, parent, [{ id: parent, delegatedFrom: null }, ...lineage(chainOf(16))])).toBe(true);
    expect(isDelegatedDescendantOf(chainOf(17).at(-1)!, parent, [{ id: parent, delegatedFrom: null }, ...lineage(chainOf(17))])).toBe(false);
    expect(isDelegatedDescendantOf(child, parent, [
      { id: parent, delegatedFrom: { parentConversationId: child } },
      { id: child, delegatedFrom: { parentConversationId: parent } },
    ])).toBe(false);
    const middle = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    expect(isDelegatedDescendantOf(child, parent, [
      { id: parent, delegatedFrom: { parentConversationId: middle } },
      { id: middle, delegatedFrom: { parentConversationId: child } },
      { id: child, delegatedFrom: { parentConversationId: parent } },
    ])).toBe(false);
    expect(isDelegatedDescendantOf(child, parent, [
      { id: parent, delegatedFrom: { parentConversationId: stranger } },
      { id: stranger, delegatedFrom: null },
      { id: child, delegatedFrom: { parentConversationId: parent } },
    ])).toBe(true);
  });

  it("only hosts this parent's own children in its panel", () => {
    const { hook, updatePanel, openInMainView } = setup();
    act(() => { hook.result.current(stranger, "panel"); });
    act(() => { hook.result.current(parent, "panel"); });
    expect(updatePanel).not.toHaveBeenCalled();
    expect(openInMainView.mock.calls).toEqual([[stranger], [parent]]);
  });

  it("accepts a child known from the parent's delegated tasks before its shell carries the lineage", () => {
    const { hook, openedPanels } = setup({
      conversations: [{ id: parent, delegatedFrom: null }, { id: child, delegatedFrom: null }],
      knownChildIds: [child],
    });
    act(() => { hook.result.current(child, "primary"); });
    expect(openedPanels()).toHaveLength(1);
  });

  it("falls back to the main view where the panel is unavailable", () => {
    const { hook, updatePanel, openInMainView } = setup({ panelAvailable: false });
    act(() => { hook.result.current(child, "panel"); });
    expect(updatePanel).not.toHaveBeenCalled();
    expect(openInMainView).toHaveBeenCalledExactlyOnceWith(child);
  });

  it("keeps archived and not yet verified tabs, and drops a child that disappears while the app runs", () => {
    const archived = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const unknown = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const panel: RightPanelState = {
      isOpen: true,
      surfaces: ["changes", delegatedAgentSurface(child), delegatedAgentSurface(archived), delegatedAgentSurface(unknown)],
      activeSurfaceId: delegatedAgentSurface(child),
    };
    const restored = setup({ panel, archivedConversationIds: [archived] });
    expect(restored.updatePanel).not.toHaveBeenCalled();
    restored.hook.rerender({
      ...restored.input,
      panel,
      conversations: [{ id: parent, delegatedFrom: null }],
      archivedConversationIds: [archived],
    });
    expect(restored.updates).toEqual([{
      isOpen: true,
      surfaces: ["changes", delegatedAgentSurface(archived), delegatedAgentSurface(unknown)],
      activeSurfaceId: delegatedAgentSurface(archived),
    }]);
    const unloaded = setup({ panel, conversations: undefined });
    expect(unloaded.updatePanel).not.toHaveBeenCalled();
  });

  it("keeps the tab of a child that gets archived while it is open", () => {
    const panel: RightPanelState = { isOpen: true, surfaces: [delegatedAgentSurface(child)], activeSurfaceId: delegatedAgentSurface(child) };
    const opened = setup({ panel });
    opened.hook.rerender({
      ...opened.input,
      panel,
      conversations: [{ id: parent, delegatedFrom: null }],
      archivedConversationIds: [child],
    });
    expect(opened.updatePanel).not.toHaveBeenCalled();
  });

  it("reports whether the chat could be opened", () => {
    const { hook, openInMainView } = setup();
    openInMainView.mockReturnValueOnce(false);
    let opened = true;
    act(() => { opened = hook.result.current(stranger, "main"); });
    expect(opened).toBe(false);
    act(() => { opened = hook.result.current(child, "panel"); });
    expect(opened).toBe(true);
  });
});

describe("delegated agent tabs per parent", () => {
  it("keeps each parent's child tabs in its own saved layout", async () => {
    const { useWorkspaceLayout } = await import("../../src/renderer/src/hooks/useWorkspaceLayout");
    const { openDelegatedAgentPanelSurface } = await import("../../src/renderer/src/utils/delegatedAgentPanel");
    const otherParent = "22222222-2222-4222-8222-222222222222";
    const hook = renderHook(
      ({ workspaceId }: { workspaceId: string }) => useWorkspaceLayout("workspace", true, { startupReady: true, workspaceId }),
      { initialProps: { workspaceId: `project:${parent}` } },
    );
    act(() => hook.result.current.updatePanel((state) => openDelegatedAgentPanelSurface(state, child)));
    expect(hook.result.current.panel.surfaces).toEqual([delegatedAgentSurface(child)]);
    expect(hook.result.current.activeTool).toBeNull();
    hook.rerender({ workspaceId: `project:${otherParent}` });
    expect(hook.result.current.panel.surfaces).toEqual([]);
    hook.rerender({ workspaceId: `project:${parent}` });
    expect(hook.result.current.panel).toEqual({
      isOpen: true,
      surfaces: [delegatedAgentSurface(child)],
      activeSurfaceId: delegatedAgentSurface(child),
    });
    hook.unmount();
    const restored = renderHook(() => useWorkspaceLayout("workspace", true, { startupReady: true, workspaceId: `project:${parent}` }));
    expect(restored.result.current.panel.activeSurfaceId).toBe(delegatedAgentSurface(child));
  });
});
