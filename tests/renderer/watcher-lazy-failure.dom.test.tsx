import { act, fireEvent, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { defaultSettings } from "../../src/shared/contracts";
import { WatcherAttachHost } from "../../src/renderer/src/components/watcher/WatcherAttachHost";
import { WatcherDockHost } from "../../src/renderer/src/components/watcher/WatcherDockHost";
import { WatcherFindingCard } from "../../src/renderer/src/components/watcher/WatcherFindingCard";
import { WatcherContext } from "../../src/renderer/src/components/watcher/watcherContext";
import { SurfaceBoundary } from "../../src/renderer/src/components/SurfaceBoundary";
import { resetWatcherDockStore, setWatcherDockOpen } from "../../src/renderer/src/hooks/useWatcherDock";
import { WATCHED_ID, finding, surfaceModel } from "./watcher-fixtures";

const dock = vi.hoisted(() => ({ chunkFails: true, renderFails: true }));

vi.mock("../../src/renderer/src/components/watcher/WatcherDock", () => {
  if (dock.chunkFails) throw new Error("chunk failed");
  return {
    WatcherDock: () => {
      if (dock.renderFails) throw new Error("render failed");
      return <p>Dock loaded</p>;
    },
  };
});
vi.mock("../../src/renderer/src/components/watcher/WatcherAttachDialog", () => {
  throw new Error("chunk failed");
});
vi.mock("../../src/renderer/src/components/ResponseMarkdown", () => {
  throw new Error("chunk failed");
});

class Window extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    return this.state.failed ? <p>Window failed</p> : this.props.children;
  }
}

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

beforeEach(() => {
  window.localStorage.clear();
  resetWatcherDockStore();
  dock.renderFails = true;
});

function renderHost(): void {
  render(
    <WatcherContext.Provider value={surfaceModel()}>
      <WatcherDockHost watchedId={WATCHED_ID} />
    </WatcherContext.Provider>,
  );
}

describe("watcher chunks that fail to load", () => {
  it("keeps the chat when the dock chunk fails", async () => {
    render(
      <Window>
        <WatcherContext.Provider value={surfaceModel()}>
          <textarea aria-label="Message" />
          <WatcherDockHost watchedId={WATCHED_ID} />
        </WatcherContext.Provider>
      </Window>,
    );
    await settle();
    expect(screen.queryByText("Window failed")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open watcher" })).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the window when the attach dialog chunk fails", async () => {
    render(
      <Window>
        <textarea aria-label="Message" />
        <WatcherAttachHost
          target={{ watchedId: WATCHED_ID, returnFocusTo: null }}
          snapshot={null}
          settings={defaultSettings}
          request={vi.fn()}
          onClose={vi.fn()}
          onAttached={vi.fn()}
          onOpenProviderSetup={vi.fn()}
          onOpenBackendSetup={vi.fn()}
        />
      </Window>,
    );
    await settle();
    expect(screen.queryByText("Window failed")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "The watcher setup could not be loaded" })).toBeInTheDocument();
  });

  it("shows a finding as plain text when the Markdown chunk fails", async () => {
    render(
      <Window>
        <WatcherFindingCard
          item={finding(3, "Trailing commas\nThe parser drops trailing commas.")}
          motionIndex={0}
          enter={false}
          onEntered={vi.fn()}
          projectRoot="/workspace"
          projectId="project"
          watchedConversationId={WATCHED_ID}
          watchedRunning={false}
          steerable={false}
          pending={null}
          failure={null}
          online
          onDeliver={vi.fn()}
          onDismiss={vi.fn()}
          statusRef={vi.fn()}
          cardRef={vi.fn()}
        />
      </Window>,
    );
    await settle();
    expect(screen.queryByText("Window failed")).not.toBeInTheDocument();
    expect(screen.getByText("The parser drops trailing commas.")).toBeInTheDocument();
  });

  it("tries again when the boundary's reset key moves", () => {
    let broken = true;
    function Surface() {
      if (broken) throw new Error("chunk failed");
      return <p>Loaded</p>;
    }
    const view = render(<SurfaceBoundary failure={() => null} resetKey={1}><Surface /></SurfaceBoundary>);
    expect(screen.queryByText("Loaded")).not.toBeInTheDocument();
    broken = false;
    view.rerender(<SurfaceBoundary failure={() => null} resetKey={1}><Surface /></SurfaceBoundary>);
    expect(screen.queryByText("Loaded")).not.toBeInTheDocument();
    view.rerender(<SurfaceBoundary failure={() => null} resetKey={2}><Surface /></SurfaceBoundary>);
    expect(screen.getByText("Loaded")).toBeInTheDocument();
  });
});

describe("a dock that fails while open", () => {
  beforeEach(() => {
    dock.chunkFails = false;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("leaves the handle in its place and loads again from it", async () => {
    renderHost();
    await settle();
    const handle = screen.getByRole("button", { name: "Open watcher" });
    expect(handle).toHaveAttribute("aria-expanded", "false");
    dock.renderFails = false;
    fireEvent.click(handle);
    await settle();
    expect(screen.getByText("Dock loaded")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open watcher" })).not.toBeInTheDocument();
  });

  it("loads again when Open watcher comes from elsewhere", async () => {
    renderHost();
    await settle();
    dock.renderFails = false;
    act(() => setWatcherDockOpen(WATCHED_ID, true, { focusHeading: true }));
    await settle();
    expect(screen.getByText("Dock loaded")).toBeInTheDocument();
  });
});
