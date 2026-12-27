import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/WorkspacePanel", () => { throw new Error("The panel could not load"); });
vi.mock("../../src/renderer/src/components/ChatWorkspace", () => ({ ChatWorkspace: () => <main className="chat-workspace" /> }));

import { WorkspaceScene, type WorkspaceSceneProps, type WorkspaceToolScene } from "../../src/renderer/src/components/WorkspaceScene";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("fills the workspace with the notice when a maximized panel cannot load", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const tools = {
    activeTool: "changes",
    panel: { surfaces: ["changes"], activeSurface: "changes", visible: true, presentation: "inline", maximized: true },
    terminal: { visible: false },
    terminalKey: "key",
    changes: {},
    historicalDiff: null,
  } as unknown as WorkspaceToolScene;
  render(
    <WorkspaceScene
      view="workspace"
      settings={{} as WorkspaceSceneProps["settings"]}
      detailState={null}
      chat={{} as WorkspaceSceneProps["chat"]}
      resizeHandle={null}
      tools={tools}
    />,
  );
  const panel = (): HTMLElement => screen.getByRole("complementary", { name: "Workspace tools" });
  expect(panel()).toHaveClass("is-maximized");
  expect(panel()).toHaveAttribute("aria-busy", "true");
  expect(await screen.findByText(/The side panel/u)).toBeVisible();
  expect(panel()).toHaveClass("is-inline", "is-maximized");
  expect(panel()).not.toHaveAttribute("aria-busy");
});
