import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ComposerAttachActions, ComposerMessageActions, type ComposerMessageActionsProps } from "../../src/renderer/src/components/composer/ComposerEntryActions";
import { failedComposerSurface } from "../../src/renderer/src/components/composer/composerSurfaceFailure";
import { lazySurface } from "../../src/renderer/src/components/lazySurface";
import { StatusSurface, StatusSurfaceBoundary } from "../../src/renderer/src/components/status-surface/StatusSurface";

const chunk = vi.hoisted(() => ({ loads: 0 }));

vi.mock("../../src/renderer/src/components/composer/ComposerSendActions", () => {
  chunk.loads += 1;
  throw new Error("missing chunk");
});
vi.mock("../../src/renderer/src/components/composer/SnapshotControl", () => {
  throw new Error("missing chunk");
});

const actions: ComposerMessageActionsProps = {
  conversationId: "conversation-1",
  primaryAction: "send-ready",
  canSendQueuedNow: false,
  running: false,
  queuedTurnId: null,
  queuedTurnStatus: null,
  queuedTurnAuthoritative: false,
  onSendQueued: async () => undefined,
  onReleaseAttachment: async () => undefined,
  onSubmit: async () => undefined,
  onStop: async () => undefined,
};

function composer(children: React.ReactNode): React.JSX.Element {
  return (
    <StatusSurfaceBoundary scope="conversation-1">
      <StatusSurface onReturnFocus={() => undefined} />
      {children}
    </StatusSurfaceBoundary>
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("composer parts that fail to load", () => {
  it("keeps Send and Stop working and offers Retry in the status pill", async () => {
    const onSubmit = vi.fn(async () => undefined);
    const onStop = vi.fn(async () => undefined);
    const view = render(composer(<ComposerMessageActions {...actions} onSubmit={onSubmit} onStop={onStop} />));

    expect((await screen.findAllByText("The message queue could not be loaded")).length).toBeGreaterThan(0);
    const messageActions = within(screen.getByRole("group", { name: "Message actions" }));
    fireEvent.click(messageActions.getByRole("button", { name: "Send message" }));
    expect(onSubmit).toHaveBeenCalledOnce();

    view.rerender(composer(<ComposerMessageActions {...actions} running primaryAction="stop-ready" onSubmit={onSubmit} onStop={onStop} />));
    fireEvent.click(messageActions.getByRole("button", { name: "Stop agent" }));
    expect(onStop).toHaveBeenCalledOnce();

    const before = chunk.loads;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(messageActions.getByRole("button", { name: "Stop agent" })).toBeInTheDocument();
    expect(chunk.loads).toBeGreaterThan(before);
  });

  it("keeps Attach working beside a camera that fails to load and offers Retry in its place", async () => {
    const onChooseAttachments = vi.fn(async () => undefined);
    render(composer(
      <ComposerAttachActions
        conversationId="conversation-1"
        running={false}
        queues={false}
        canSteer={undefined}
        latestHarnessId={null}
        imageInputUnavailableReason={null}
        attachmentCount={0}
        attachmentDisabled={false}
        onChooseAttachments={onChooseAttachments}
      />,
    ));
    const attach = within(screen.getByRole("group", { name: "Attach" }));
    expect(await attach.findByRole("button", { name: "Snapshots could not be loaded. Retry" })).toBeInTheDocument();
    fireEvent.click(attach.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    expect(onChooseAttachments).toHaveBeenCalledOnce();
  });

  it("stays silent about a part nobody asked for", async () => {
    const Panel = lazySurface<{ open: boolean }>(
      () => Promise.reject(new Error("missing chunk")),
      failedComposerSurface("The goal panel", ({ open }) => open),
    );
    const panel = (open: boolean): React.JSX.Element => composer(<Suspense fallback={null}><Panel open={open} /></Suspense>);
    const view = render(panel(false));
    await act(async () => undefined);
    expect(screen.queryByText("The goal panel could not be loaded")).not.toBeInTheDocument();
    view.rerender(panel(true));
    expect((await screen.findAllByText("The goal panel could not be loaded")).length).toBeGreaterThan(0);
  });
});
