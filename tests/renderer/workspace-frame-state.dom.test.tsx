import { cleanup, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Conversation, Project } from "../../src/shared/contracts";

vi.mock("../../src/renderer/src/components/WorkspaceHeader", () => ({ WorkspaceHeader: () => null }));
vi.mock("../../src/renderer/src/components/WorkspaceScene", () => ({ WorkspaceScene: () => null }));
vi.mock("../../src/renderer/src/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("../../src/renderer/src/components/AppNavigationOverlays", () => ({ AppNavigationOverlays: () => null }));
vi.mock("../../src/renderer/src/components/AppStatusOverlays", () => ({
  AppStatusOverlays: () => null,
  StatusToastStack: () => null,
}));
vi.mock("../../src/renderer/src/components/WelcomeGuideHost", () => ({ WelcomeGuideHost: () => null }));
vi.mock("../../src/renderer/src/components/HelpGuideHost", () => ({ HelpGuideHost: () => null }));
vi.mock("../../src/renderer/src/components/SplitDropLayer", () => ({ SplitDropLayer: () => null }));
vi.mock("../../src/renderer/src/components/workspace-header/PanelLayoutControls", () => ({
  PanelLayoutControls: () => null,
}));
vi.mock("../../src/renderer/src/hooks/useThreadNotifications", () => ({ ThreadNotifications: () => null }));

import { AppLayout } from "../../src/renderer/src/components/AppLayout";
import { panelFillsWorkspace } from "../../src/renderer/src/utils/rightPanelSurfaces";
import { appLayoutProps } from "./support/app-layout";
import { FixedSidebarProfiles } from "./work-scope-fixtures";

type LayoutProps = ComponentProps<typeof AppLayout>;

const project = {
  id: "55555555-5555-4555-8555-555555555555",
  name: "Inertia",
  path: "/workspace/inertia",
  status: "ready",
} as Project;
const conversation = {
  id: "56565656-5656-4656-8656-565656565656",
  projectId: project.id,
  title: "Chat",
  createdAt: "2026-10-18T10:00:00.000Z",
  updatedAt: "2026-10-18T10:00:00.000Z",
} as Conversation;

function layout({ toolsVisible = true, panel = {}, split = false, view = "workspace" }: {
  toolsVisible?: boolean;
  panel?: { maximized?: boolean; presentation?: string };
  split?: boolean;
  view?: LayoutProps["view"];
}): React.JSX.Element {
  const props = appLayoutProps(project, conversation);
  return (
    <AppLayout
      {...props}
      view={view}
      workspaceLayout={{ ...props.workspaceLayout, toolsVisible }}
      scenePanel={{ panel: { isOpen: toolsVisible } } as LayoutProps["scenePanel"]}
      placement={{ ...props.placement, splitConversationIds: new Set(split ? [conversation.id] : []) }}
      scene={{
        ...props.scene,
        tools: { panel: { presentation: "inline", visible: toolsVisible, ...panel }, usage: {}, changes: {} },
        splitScene: split ? { panes: [] } : null,
      } as unknown as LayoutProps["scene"]}
    />
  );
}

function frameClasses(): { frame: DOMTokenList; body: DOMTokenList } {
  return {
    frame: document.querySelector(".workspace-frame")!.classList,
    body: document.querySelector(".workspace-body")!.classList,
  };
}

beforeEach(() => {
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: new Proxy({}, {
      get: (_target, key) => typeof key === "string" && key.startsWith("on")
        ? () => () => undefined
        : () => new Promise(() => undefined),
    }),
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "inertia");
});

describe("workspace frame state", () => {
  it("marks the frame and body only while an inline panel fills the workspace", () => {
    const view = render(layout({ panel: { maximized: true } }), { wrapper: FixedSidebarProfiles });
    expect([...frameClasses().frame]).toEqual(expect.arrayContaining(["has-right-panel", "has-maximized-panel"]));
    expect(frameClasses().body).toContain("has-maximized-panel");
    for (const state of [
      { panel: {} },
      { panel: { maximized: true, presentation: "stacked" } },
      { panel: { maximized: true }, toolsVisible: false },
      { panel: { maximized: true }, split: true },
      { panel: { maximized: true }, view: "library" as const },
    ]) {
      view.rerender(layout(state));
      expect(frameClasses().frame, JSON.stringify(state)).not.toContain("has-maximized-panel");
      expect(frameClasses().body, JSON.stringify(state)).not.toContain("has-maximized-panel");
    }
  });

  it("marks the frame while the workspace shows a split view", () => {
    const view = render(layout({ split: true }), { wrapper: FixedSidebarProfiles });
    expect(frameClasses().frame).toContain("has-split-view");
    view.rerender(layout({ split: true, view: "library" }));
    expect(frameClasses().frame).not.toContain("has-split-view");
    view.rerender(layout({}));
    expect(frameClasses().frame).not.toContain("has-split-view");
  });

  it("reads a panel as filling the workspace only when it is maximized, shown and inline", () => {
    expect(panelFillsWorkspace({ maximized: true, presentation: "inline" })).toBe(true);
    expect(panelFillsWorkspace({ maximized: true, visible: false, presentation: "inline" })).toBe(false);
    expect(panelFillsWorkspace({ maximized: true, presentation: "sheet" })).toBe(false);
    expect(panelFillsWorkspace({ presentation: "inline" })).toBe(false);
    expect(panelFillsWorkspace(undefined)).toBe(false);
  });
});
