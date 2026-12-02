import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useConversationPaneLayout } from "../../src/renderer/src/hooks/useConversationPaneLayout";
import { serializeRightPanelState } from "../../src/renderer/src/utils/rightPanelSurfaces";

function panelKey(conversationId: string): string {
  return `inertia:layout:split-pane-panel:${conversationId}:v1`;
}

function seedPanel(conversationId: string, surface: "files" | "preview" | "changes", isOpen: boolean): void {
  window.localStorage.setItem(
    panelKey(conversationId),
    serializeRightPanelState({ isOpen, surfaces: [surface], activeSurfaceId: surface }),
  );
}

describe("useConversationPaneLayout", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        get length() {
          return values.size;
        },
        clear: () => values.clear(),
        getItem: (key: string) => values.get(key) ?? null,
        key: (index: number) => [...values.keys()][index] ?? null,
        removeItem: (key: string) => values.delete(key),
        setItem: (key: string, value: string) => values.set(key, value),
      } satisfies Storage,
    });
  });

  it("projects the new conversation's tool state on its first render", () => {
    seedPanel("alpha", "files", true);
    seedPanel("beta", "preview", true);
    const observations: Array<{
      conversationId: string;
      activeTool: string | null;
      toolsVisible: boolean;
    }> = [];
    const hook = renderHook(
      ({ conversationId }: { conversationId: string }) => {
        const layout = useConversationPaneLayout(conversationId);
        observations.push({
          conversationId,
          activeTool: layout.activeTool,
          toolsVisible: layout.toolsVisible,
        });
        return layout;
      },
      { initialProps: { conversationId: "alpha" } },
    );

    expect(hook.result.current.activeTool).toBe("files");
    observations.length = 0;
    hook.rerender({ conversationId: "beta" });

    expect(observations[0]).toEqual({
      conversationId: "beta",
      activeTool: "preview",
      toolsVisible: true,
    });
    expect(hook.result.current.activeTool).toBe("preview");
  });

  it.each(["getItem", "setItem"] as const)("keeps split-pane controls usable when layout storage fails (%s)", (method) => {
    vi.spyOn(window.localStorage, method).mockImplementation(() => {
      throw new DOMException("Storage unavailable", method === "getItem" ? "SecurityError" : "QuotaExceededError");
    });
    const hook = renderHook(({ id }) => useConversationPaneLayout(id), { initialProps: { id: "alpha" } });
    act(() => hook.result.current.openSurface("files"));
    expect(hook.result.current.activeTool).toBe("files");
    act(() => hook.result.current.closeAllSurfaces());
    expect(hook.result.current.toolsVisible).toBe(false);
    hook.rerender({ id: "beta" });
    expect(hook.result.current.activeTool).toBeNull();
    act(() => hook.result.current.openSurface("terminal"));
    expect(hook.result.current.terminalOpen).toBe(true);
  });

  it("does not briefly reopen tools for a conversation persisted as closed", () => {
    seedPanel("alpha", "files", true);
    seedPanel("beta", "changes", false);
    const observations: Array<{
      conversationId: string;
      activeTool: string | null;
      toolsVisible: boolean;
    }> = [];
    const hook = renderHook(
      ({ conversationId }: { conversationId: string }) => {
        const layout = useConversationPaneLayout(conversationId);
        observations.push({
          conversationId,
          activeTool: layout.activeTool,
          toolsVisible: layout.toolsVisible,
        });
        return layout;
      },
      { initialProps: { conversationId: "alpha" } },
    );

    observations.length = 0;
    hook.rerender({ conversationId: "beta" });

    expect(observations[0]).toEqual({
      conversationId: "beta",
      activeTool: null,
      toolsVisible: false,
    });
    expect(hook.result.current.activeTool).toBeNull();
  });

  it("opens the launcher first without borrowing another task's last panel", () => {
    window.localStorage.setItem(
      "inertia:layout:last-workspace-tool:v2",
      "terminal",
    );
    const hook = renderHook(() => useConversationPaneLayout("alpha"));

    expect(hook.result.current.activeTool).toBeNull();
    expect(hook.result.current.toolsVisible).toBe(false);
    act(() => hook.result.current.toggleWorkspaceTools());

    expect(hook.result.current.activeTool).toBeNull();
    expect(hook.result.current.toolsVisible).toBe(true);
    expect(window.localStorage.getItem("inertia:layout:split-pane-panel:alpha:v1"))
      .toBe(JSON.stringify({ isOpen: true, activeSurfaceId: null, surfaces: [] }));

    act(() => hook.result.current.openSurface("files"));
    expect(hook.result.current.activeTool).toBe("files");
    expect(window.localStorage.getItem(panelKey("alpha")))
      .toBe(JSON.stringify({ isOpen: true, activeSurfaceId: "files", surfaces: ["files"] }));
  });
  it("toggles the active Terminal surface from the toolbar without opening a second dock", () => {
    const hook = renderHook(() => useConversationPaneLayout("alpha"));
    act(() => hook.result.current.openSurface("terminal"));
    expect(hook.result.current.terminalOpen).toBe(true);
    act(() => hook.result.current.openTerminal());
    expect(hook.result.current.activeTool).toBe("terminal");
    expect(window.localStorage.getItem("inertia:layout:terminal-dock:split%3Aalpha:v1")).toBeNull();
    act(() => hook.result.current.toggleTerminal());
    expect(hook.result.current.terminalOpen).toBe(false);
    expect(hook.result.current.toolsVisible).toBe(false);
    act(() => hook.result.current.toggleTerminal());
    expect(hook.result.current.terminalOpen).toBe(true);
    expect(hook.result.current.toolsVisible).toBe(false);
  });

});
