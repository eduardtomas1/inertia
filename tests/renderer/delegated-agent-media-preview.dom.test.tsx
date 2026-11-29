import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildWorkspaceMediaPreviewTarget, type WorkspaceMediaPreviewTarget } from "../../src/shared/workspace-media-preview";
import type { MediaPreviewHandler, WorkspaceToolScene } from "../../src/renderer/src/components/WorkspaceScene";

vi.mock("../../src/renderer/src/components/ChatWorkspace", () => ({
  ChatWorkspace: () => <div>Parent chat</div>,
}));

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/renderer/src/components/lazySurfaceLoaders")>()),
  prefetchWorkspaceTool: () => undefined,
}));

vi.mock("../../src/renderer/src/components/ConversationDetailState", () => ({
  ConversationDetailState: () => <div>Detail loading</div>,
}));

vi.mock("../../src/renderer/src/components/DetachedConversationPlaceholder", () => ({
  DetachedConversationPlaceholder: () => <div>Detached placeholder</div>,
}));

vi.mock("../../src/renderer/src/components/watcher/WatcherDockHost", () => ({
  WatcherDockHost: () => null,
}));

vi.mock("../../src/renderer/src/hooks/useChatMinimumHeight", () => ({
  useChatMinimumHeight: () => undefined,
}));

vi.mock("../../src/renderer/src/hooks/useNativePreviewSuspension", () => ({
  useNativePreviewSuspension: () => undefined,
}));

vi.mock("../../src/renderer/src/components/media/WorkspaceMediaViewer", () => ({
  WorkspaceMediaViewer: ({ target }: { target: WorkspaceMediaPreviewTarget }) => (
    <div>Viewer {target.name}</div>
  ),
}));

import { WorkspaceScene } from "../../src/renderer/src/components/WorkspaceScene";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const PARENT = "22222222-2222-4222-8222-222222222222";
const CHILD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("media previewed from a child in the side panel", () => {
  it("stays open for the hosting parent and shows the file through the child's own opener", async () => {
    const parentFile = vi.fn();
    const childFile = vi.fn();
    const target = buildWorkspaceMediaPreviewTarget({
      projectId: PROJECT_ID,
      conversationId: CHILD,
      relativePath: "docs/report.pdf",
    }) as WorkspaceMediaPreviewTarget;
    const noop = (): void => undefined;
    const tools = {
      activeTool: null,
      panel: {
        surfaces: [`agent:${CHILD}`], activeSurface: `agent:${CHILD}`, visible: true,
        delegatedAgents: { resolve: () => ({ id: CHILD, title: "Child" }), onActivate: noop, onOpenInMainView: noop },
        onActivateSurface: noop, onOpenSurface: noop, onCloseSurface: noop,
      },
      terminal: { visible: false },
      terminalKey: "key",
      agentPane: (preview: MediaPreviewHandler | undefined) => (
        <button type="button" onClick={() => preview?.(target, childFile)}>Child media</button>
      ),
    } as unknown as WorkspaceToolScene;
    render(
      <WorkspaceScene
        view="workspace"
        settings={{} as never}
        detailState={null}
        chat={{ project: { id: PROJECT_ID, normalizedPath: "/work/repo" }, conversation: { id: PARENT }, onOpenTurnFile: parentFile } as never}
        resizeHandle={null}
        tools={tools}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Child media" }));
    expect(await screen.findByRole("dialog", { name: "report.pdf" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show in Files" }));
    expect(childFile).toHaveBeenCalledExactlyOnceWith("docs/report.pdf");
    expect(parentFile).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "report.pdf" })).toBeNull();
  });
});
