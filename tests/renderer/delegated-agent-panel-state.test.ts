import { describe, expect, it } from "vitest";

import {
  activeRightPanelSurface,
  closeRightPanelSurface,
  EMPTY_RIGHT_PANEL_STATE,
  openRightPanelSurface,
  parseRightPanelState,
  serializeRightPanelState,
} from "../../src/renderer/src/utils/rightPanelSurfaces";
import {
  activeRightPanelAgentId,
  delegatedAgentSurface,
  openDelegatedAgentPanelSurface,
  retainDelegatedAgentPanelSurfaces,
} from "../../src/renderer/src/utils/delegatedAgentPanel";

const childA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const childB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const tabA = delegatedAgentSurface(childA);
const tabB = delegatedAgentSurface(childB);

describe("delegated agent tabs in the right panel state", () => {
  it("opens a child as an agent tab beside the tool tabs and activates an existing one instead of duplicating it", () => {
    const withTool = openRightPanelSurface(EMPTY_RIGHT_PANEL_STATE, "changes");
    const first = openDelegatedAgentPanelSurface(withTool, childA);
    expect(first).toEqual({ isOpen: true, surfaces: ["changes", tabA], activeSurfaceId: tabA });
    const second = openDelegatedAgentPanelSurface(first, childB);
    expect(second.surfaces).toEqual(["changes", tabA, tabB]);
    const again = openDelegatedAgentPanelSurface(openRightPanelSurface(second, "changes"), childA);
    expect(again).toEqual({ isOpen: true, surfaces: ["changes", tabA, tabB], activeSurfaceId: tabA });
  });

  it("reports the active child separately from the active tool", () => {
    const state = openDelegatedAgentPanelSurface(openRightPanelSurface(EMPTY_RIGHT_PANEL_STATE, "files"), childA);
    expect(activeRightPanelAgentId(state)).toBe(childA);
    expect(activeRightPanelSurface(state)).toBeNull();
    const tool = openRightPanelSurface(state, "files");
    expect(activeRightPanelAgentId(tool)).toBeNull();
    expect(activeRightPanelSurface(tool)).toBe("files");
    expect(activeRightPanelAgentId({ ...state, isOpen: false })).toBeNull();
  });

  it("falls back to the neighbouring tab when the active child closes and hides the panel when the last tab closes", () => {
    const state = { isOpen: true, surfaces: ["changes", tabA, tabB], activeSurfaceId: tabA } as const;
    expect(closeRightPanelSurface({ ...state, surfaces: [...state.surfaces] }, tabA)).toEqual({
      isOpen: true,
      surfaces: ["changes", tabB],
      activeSurfaceId: tabB,
    });
    const last = closeRightPanelSurface({ isOpen: true, surfaces: [tabB], activeSurfaceId: tabB }, tabB);
    expect(last).toEqual({ isOpen: false, surfaces: [], activeSurfaceId: null });
  });

  it("refuses a malformed child id", () => {
    expect(openDelegatedAgentPanelSurface(EMPTY_RIGHT_PANEL_STATE, "not-a-chat")).toBe(EMPTY_RIGHT_PANEL_STATE);
  });

  it("restores agent tabs from layout storage and drops malformed ones", () => {
    const stored = serializeRightPanelState({ isOpen: true, surfaces: ["plan", tabA], activeSurfaceId: tabA });
    expect(parseRightPanelState(stored)).toEqual({ isOpen: true, surfaces: ["plan", tabA], activeSurfaceId: tabA });
    expect(parseRightPanelState(JSON.stringify({
      isOpen: true,
      surfaces: ["plan", "agent:", "agent:../x", tabB, tabB],
      activeSurfaceId: "agent:",
    }))).toEqual({ isOpen: true, surfaces: ["plan", tabB], activeSurfaceId: "plan" });
  });

  it("reads a layout saved before agent tabs existed and can add a child on top of it", () => {
    const legacy = '{"isOpen":true,"activeSurfaceId":"terminal","surfaces":["changes","terminal"]}';
    const restored = parseRightPanelState(legacy);
    expect(restored).toEqual({ isOpen: true, surfaces: ["changes", "terminal"], activeSurfaceId: "terminal" });
    expect(openDelegatedAgentPanelSurface(restored!, childA)).toEqual({
      isOpen: true,
      surfaces: ["changes", "terminal", tabA],
      activeSurfaceId: tabA,
    });
  });

  it("drops tabs whose child no longer exists", () => {
    const state = { isOpen: true, surfaces: ["changes", tabA, tabB], activeSurfaceId: tabA } as const;
    expect(retainDelegatedAgentPanelSurfaces({ ...state, surfaces: [...state.surfaces] }, (id) => id === childB)).toEqual({
      isOpen: true,
      surfaces: ["changes", tabB],
      activeSurfaceId: tabB,
    });
    expect(retainDelegatedAgentPanelSurfaces({ isOpen: true, surfaces: [tabA], activeSurfaceId: tabA }, () => false))
      .toEqual({ isOpen: false, surfaces: [], activeSurfaceId: null });
  });
});
