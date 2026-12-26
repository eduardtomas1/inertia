import { StrictMode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";

import type {
  ChatAttachment,
  Conversation,
  ConversationContextPacketSummary,
  ProviderInfo,
} from "../../src/shared/contracts";
import {
  versionedContinuationIdentityForSelection,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { Composer } from "../../src/renderer/src/components/Composer";
import {
  composerMediaQueueKey,
} from "../../src/renderer/src/components/composer/composerQueuedMediaOwnership";
import type { QueueCommandRunner } from "../../src/renderer/src/components/composer/runtimeQueueClient";
import type { MessageQueueResult, QueuedMessage } from "../../src/shared/queued-messages";
import {
  prepareComposerDetachment,
  registerComposerOwnership,
} from "../../src/renderer/src/utils/composerOwnership";
import type { ComposerAttachmentImportLease } from "../../src/renderer/src/utils/composerAttachments";
import { MODEL_FAVORITES_STORAGE_KEY } from "../../src/renderer/src/utils/modelFavorites";
import { requestComposerPrefill } from "../../src/renderer/src/utils/composerPrefill";

const provider: ProviderInfo = {
  id: "codex",
  label: "Codex",
  command: "codex",
  available: true,
  version: "1.0.0",
  executable: "/opt/bin/codex",
  installState: "installed",
  authState: "authenticated",
  canRun: true,
  statusMessage: "Connected",
  models: [],
  rateLimits: [],
  metadataState: {
    models: {
      freshness: "unavailable",
      provenance: null,
      updatedAt: null,
      lastAttemptedAt: null,
      refreshing: false,
    },
    rateLimits: {
      freshness: "unavailable",
      provenance: null,
      updatedAt: null,
      lastAttemptedAt: null,
      refreshing: false,
    },
  },
};

function conversation(id: string): Conversation {
  return {
    id,
    projectId: "11111111-1111-4111-8111-111111111111",
    title: id,
    providerId: "codex",
    modelSelection: providerNativeModelSelection({
      providerId: "codex",
      modelId: "provider-default",
      reasoningEffort: null,
    }),
    continuationIdentity: null,
    model: "",
    reasoningEffort: "",
    interactionMode: "build",
    accessMode: "supervised",
    status: "idle",
    attentionKind: null,
    branch: "main",
    worktreePath: null,
    providerSessionId: null,
    archivedAt: null,
    settledAt: null,
    completedAt: null,
    lastViewedAt: null,
    createdAt: "2026-08-20T08:00:00.000Z",
    updatedAt: "2026-08-20T08:00:00.000Z",
  };
}

function attachment(id: string): ChatAttachment {
  return {
    id,
    name: `${id}.png`,
    path: `/private/tmp/${id}.png`,
    mimeType: "image/png",
    size: 128,
  };
}

function attachmentLease(attachments: ChatAttachment[]): ComposerAttachmentImportLease {
  return {
    attachments,
    commit: async () => undefined,
    cancel: async () => undefined,
  };
}

function contextPacket(
  current: Conversation,
  consumedMessageId: string | null,
): ConversationContextPacketSummary {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    sourceConversationId: "44444444-4444-4444-8444-444444444444",
    targetConversationId: current.id,
    sourceProjectId: "55555555-5555-4555-8555-555555555555",
    targetProjectId: current.projectId,
    sourceConversationTitle: "Reviewed context",
    sourceProjectName: "Inertia",
    sourceWorkspaceLabel: "Project checkout · main",
    targetWorkspaceLabel: "Project checkout · main",
    workspaceRelation: "same-workspace",
    note: null,
    messageCount: 1,
    characterCount: 42,
    droppedMessageCount: 0,
    createdAt: current.createdAt,
    consumedMessageId,
    consumedAt: consumedMessageId ? current.updatedAt : null,
    sourceState: "available",
  };
}

function composerProps(
  current: Conversation,
  overrides: Partial<React.ComponentProps<typeof Composer>> = {},
): React.ComponentProps<typeof Composer> {
  return {
    conversation: current,
    providers: [provider],
    actions: [],
    disabled: false,
    sending: false,
    running: false,
    mentionResults: [],
    usage: null,
    usageDisplayMode: "compact",
    skills: [],
    skillsCapability: null,
    skillsLoading: false,
    skillsError: null,
    onSend: async () => undefined,
    onListSkills: async () => undefined,
    onUpdateConversation: async () => undefined,
    onChooseAttachments: async () => null,
    onImportAttachments: async () => null,
    onReleaseAttachment: async () => undefined,
    onRunAction: () => undefined,
    onMentionQuery: () => undefined,
    onConnectProvider: () => undefined,
    onRefreshProvider: () => undefined,
    onOpenProviderSetup: () => undefined,
    onOpenBackendSetup: () => undefined,
    onProbeBackendProfile: async () => undefined,
    onUsageDisplayModeChange: () => undefined,
    onOpenResume: () => undefined,
    onStop: async () => undefined,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("composer detachment ownership", () => {
  it.each([true, false])("applies a starred model with explicit profile=%s without elevating legacy favorites", async (explicit) => {
    const current = conversation("favorite-owner");
    const favoriteSelection = providerNativeModelSelection({
      providerId: "codex", modelId: "agent", reasoningEffort: "high",
    });
    const configuration = { accessMode: "full", interactionMode: "plan", fastMode: true };
    window.localStorage.setItem(MODEL_FAVORITES_STORAGE_KEY, JSON.stringify({ version: 2, favorites: [{
      harnessId: favoriteSelection.harnessId, backendProfileId: favoriteSelection.backendProfileId,
      modelId: "agent", reasoningEffort: "high", ...(explicit ? { configuration } : {}),
    }] }));
    const available: ProviderInfo = { ...provider, models: [{
      id: "agent", label: "Saved Agent", description: "", isDefault: true,
      inputModalities: ["text"], reasoningOptions: [{ value: "high", label: "High", description: "" }],
      defaultReasoningEffort: "high",
      fastMode: { providerValue: "priority", label: "Fast", description: "", isDefault: false },
    }], metadataState: { ...provider.metadataState, models: {
      ...provider.metadataState.models, freshness: "fresh", provenance: "provider",
    } } };
    const onUpdateConversation = vi.fn<React.ComponentProps<typeof Composer>["onUpdateConversation"]>(async () => undefined);
    render(<Composer {...composerProps(current, { providers: [available], onUpdateConversation })} />);
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    fireEvent.click((await screen.findByTitle("Saved Agent")).closest("button")!);
    await waitFor(() => expect(onUpdateConversation).toHaveBeenCalledOnce());
    expect(onUpdateConversation.mock.calls[0]![0]).toMatchObject({
      modelSelection: { reasoningEffort: "high", providerOptions: explicit ? { fastMode: "priority" } : {} },
    });
    if (explicit) expect(onUpdateConversation.mock.calls[0]![0]).toMatchObject({ accessMode: "full", interactionMode: "plan" });
    else {
      expect(onUpdateConversation.mock.calls[0]![0]).not.toHaveProperty("accessMode");
      expect(onUpdateConversation.mock.calls[0]![0]).not.toHaveProperty("interactionMode");
    }
  });

  it("flushes the exact pending text and permits a text-only draft in Strict Mode", () => {
    vi.useFakeTimers();
    const current = conversation("text-draft");
    const view = render(
      <StrictMode>
        <Composer {...composerProps(current)} />
      </StrictMode>,
    );
    const input = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(input, { target: { value: "a" } });
    fireEvent.change(input, { target: { value: "an exact pending draft" } });
    expect(window.localStorage.getItem(`inertia:draft:${current.id}`)).toBe("a");

    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "ready",
      draft: "an exact pending draft",
    });
    expect(window.localStorage.getItem(`inertia:draft:${current.id}`))
      .toBe("an exact pending draft");

    view.unmount();
    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "ready",
      draft: "an exact pending draft",
    });
  });

  it("returns a persisted draft when its composer is not mounted", () => {
    window.localStorage.setItem(
      "inertia:draft:inactive-chat",
      "draft from an inactive sidebar chat",
    );

    expect(prepareComposerDetachment("inactive-chat")).toEqual({
      status: "ready",
      draft: "draft from an inactive sidebar chat",
    });
  });

  it("does not let stale ownership cleanup remove a replacement", () => {
    const firstCleanup = registerComposerOwnership("replacement", () => ({
      status: "blocked",
      blocker: "attachments",
      reason: "first",
      draft: "first draft",
    }));
    const secondCleanup = registerComposerOwnership("replacement", () => ({
      status: "blocked",
      blocker: "prompt-context",
      reason: "replacement",
      draft: "replacement draft",
    }));

    firstCleanup();
    expect(prepareComposerDetachment("replacement")).toEqual({
      status: "blocked",
      blocker: "prompt-context",
      reason: "replacement",
      draft: "replacement draft",
    });

    secondCleanup();
    expect(prepareComposerDetachment("replacement")).toEqual({ status: "ready", draft: "" });
  });

  it("removes accepted attachment chips while preserving a concurrent prefill", async () => {
    const current = conversation("prefill-during-send");
    const image = attachment("accepted");
    let accept!: () => void;
    const onSend = vi.fn(() => new Promise<void>((resolve) => { accept = resolve; }));
    const onReleaseAttachment = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      onSend, onReleaseAttachment,
      onChooseAttachments: async () => attachmentLease([image]),
    })} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    await screen.findByText(image.name);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Original request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    act(() => { requestComposerPrefill({ conversationId: current.id, text: "New context" }); });
    await act(async () => accept());
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Original request\n\nNew context");
    expect(screen.queryByText(image.name)).not.toBeInTheDocument();
    expect(onReleaseAttachment).not.toHaveBeenCalled();
  });

  it("keeps failed attachments sendable when the draft changed during the send", async () => {
    const current = conversation("prefill-during-failed-send");
    const image = attachment("retained");
    let fail!: () => void;
    const onSend = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error("The runtime rejected the turn."));
      }))
      .mockResolvedValue(undefined);
    const onReleaseAttachment = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      onSend, onReleaseAttachment,
      onChooseAttachments: async () => attachmentLease([image]),
    })} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    await screen.findByText(image.name);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Original request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    act(() => { requestComposerPrefill({ conversationId: current.id, text: "New context" }); });
    await act(async () => fail());

    expect(screen.getByText(image.name)).toBeInTheDocument();
    expect(onReleaseAttachment).not.toHaveBeenCalled();
    expect(prepareComposerDetachment(current.id)).toMatchObject({ status: "blocked", blocker: "attachments" });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend.mock.calls[1]![1]).toEqual([image]);
  });

  it("keeps failed attachments sendable after a newer follow-up claimed the send", async () => {
    const current = conversation("follow-up-during-failed-send");
    const image = attachment("retained-after-follow-up");
    let fail!: () => void;
    const onSend = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error("The runtime rejected the turn."));
      }))
      .mockResolvedValue(undefined);
    const onReleaseAttachment = vi.fn(async () => undefined);
    const props = composerProps(current, {
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        harnessId: "codex-app-server",
      },
      onSend, onReleaseAttachment,
      onChooseAttachments: async () => attachmentLease([image]),
    });
    const view = render(<Composer {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    await screen.findByText(image.name);
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "Original request" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    view.rerender(<Composer {...props} running />);
    fireEvent.change(input, { target: { value: "Follow-up" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    expect(onSend.mock.calls[1]![1]).toEqual([]);
    await act(async () => fail());

    expect(screen.getByText(image.name)).toBeInTheDocument();
    expect(onReleaseAttachment).not.toHaveBeenCalled();
    view.rerender(<Composer {...props} />);
    view.rerender(<Composer {...props} running />);
    fireEvent.change(input, { target: { value: "Retry" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(3));
    expect(onSend.mock.calls[2]![1]).toEqual([image]);
  });

  it("reports context blockers for the owning conversation", () => {
    const diffOwner = conversation("diff-owner");
    const previewOwner = conversation("preview-owner");
    render(
      <>
        <section aria-label="Diff owner">
          <Composer {...composerProps(diffOwner, {
            promptContext: "Diff selection for src/index.ts",
          })} />
        </section>
        <section aria-label="Preview owner">
          <Composer {...composerProps(previewOwner, {
            previewContextUrl: "http://127.0.0.1:4173/preview",
          })} />
        </section>
      </>,
    );

    fireEvent.click(within(screen.getByRole("region", { name: "Preview owner" }))
      .getByRole("button", { name: /Attach current preview/u }));

    expect(prepareComposerDetachment(diffOwner.id)).toEqual({
      status: "blocked",
      blocker: "prompt-context",
      reason: "Remove the selected diff or review context before moving this chat to a window.",
      draft: "",
    });
    expect(prepareComposerDetachment(previewOwner.id)).toEqual({
      status: "blocked",
      blocker: "preview-context",
      reason: "Remove the selected preview before moving this chat to a window.",
      draft: "",
    });
  });

  it("dismisses an unselected preview by keyboard and keeps it dismissed after rerender and send", async () => {
    const current = conversation("dismiss-preview-suggestion");
    const onSend = vi.fn(async () => undefined);
    const props = composerProps(current, { previewContextUrl: "http://127.0.0.1:4173/preview", onSend });
    const view = render(<Composer {...props} />);
    expect(screen.getByRole("button", { name: /Attach current preview/u })).toHaveAttribute("aria-pressed", "false");
    const dismiss = screen.getByRole("button", { name: "Dismiss preview suggestion" });
    dismiss.focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: /Attach current preview/u })).toBeNull();
    expect(prepareComposerDetachment(current.id)).toEqual({ status: "ready", draft: "" });
    view.rerender(<Composer {...props} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Only this message." } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledExactlyOnceWith("Only this message.", [], undefined));
    expect(screen.queryByRole("button", { name: /Attach current preview/u })).toBeNull();
    expect(JSON.stringify(window.localStorage)).not.toContain(props.previewContextUrl);
  });

  it("removes selected preview context from the owning draft and outgoing request", async () => {
    const current = conversation("remove-preview-context");
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, { previewContextUrl: "http://127.0.0.1:4173/preview", onSend })} />);
    fireEvent.click(screen.getByRole("button", { name: /Attach current preview/u }));
    expect(prepareComposerDetachment(current.id)).toMatchObject({ status: "blocked", blocker: "preview-context" });
    const remove = screen.getByRole("button", { name: "Remove attached preview" });
    remove.focus();
    await userEvent.setup().keyboard(" ");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    expect(prepareComposerDetachment(current.id)).toEqual({ status: "ready", draft: "" });
    expect(screen.queryByRole("button", { name: /Preview attached/u })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "No preview context." } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledExactlyOnceWith("No preview context.", [], undefined));
  });

  it("marks the preview suggestion with plus and check icons instead of text glyphs", () => {
    render(<Composer {...composerProps(conversation("preview-marks"), { previewContextUrl: "http://127.0.0.1:4173/preview" })} />);
    const toggle = screen.getByRole("button", { name: /Attach current preview/u });
    expect(toggle.querySelector("svg.lucide-plus")).not.toBeNull();
    expect(toggle).not.toHaveTextContent(/[+✓]/u);
    fireEvent.click(toggle);
    const attached = screen.getByRole("button", { name: /Preview attached/u });
    expect(attached.querySelector("svg.lucide-check")).not.toBeNull();
    expect(attached).not.toHaveTextContent(/[+✓]/u);
  });

  it("scopes dismissed suggestions to their conversation and URL without affecting another pane", () => {
    const first = conversation("first-preview-owner");
    const second = conversation("second-preview-owner");
    const url = "http://127.0.0.1:4173/preview";
    const firstProps = composerProps(first, { previewContextUrl: url });
    const secondProps = composerProps(second, { previewContextUrl: url });
    const layout = (owner = first, previewContextUrl = url) => <>
      <section aria-label="First preview"><Composer {...firstProps} conversation={owner} previewContextUrl={previewContextUrl} /></section>
      <section aria-label="Second preview"><Composer {...secondProps} /></section>
    </>;
    const view = render(layout());
    const firstPane = within(screen.getByRole("region", { name: "First preview" }));
    const secondPane = within(screen.getByRole("region", { name: "Second preview" }));
    fireEvent.click(firstPane.getByRole("button", { name: "Dismiss preview suggestion" }));
    expect(secondPane.getByRole("button", { name: /Attach current preview/u })).toBeInTheDocument();
    view.rerender(layout(first, `${url}/new`));
    expect(firstPane.getByRole("button", { name: /Attach current preview/u })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(firstPane.getByRole("button", { name: "Dismiss preview suggestion" }));
    view.rerender(layout(conversation("switched-preview-owner")));
    expect(firstPane.getByRole("button", { name: /Attach current preview/u })).toBeInTheDocument();
    view.rerender(layout());
    expect(firstPane.queryByRole("button", { name: /Attach current preview/u })).toBeNull();
    expect(secondPane.getByRole("button", { name: /Attach current preview/u })).toBeInTheDocument();
  });

  it("never silently attaches a dismissed URL when a selected preview navigates back to it", async () => {
    const current = conversation("preview-navigation-owner");
    const url = "http://127.0.0.1:4173/preview";
    const onSend = vi.fn(async () => undefined);
    const props = composerProps(current, { previewContextUrl: url, onSend });
    const view = render(<Composer {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss preview suggestion" }));
    view.rerender(<Composer {...props} previewContextUrl={`${url}/new`} />);
    fireEvent.click(screen.getByRole("button", { name: /Attach current preview/u }));
    expect(prepareComposerDetachment(current.id)).toMatchObject({ blocker: "preview-context" });
    view.rerender(<Composer {...props} />);
    expect(screen.queryByRole("button", { name: /Preview attached/u })).toBeNull();
    expect(prepareComposerDetachment(current.id)).toEqual({ status: "ready", draft: "" });
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "No hidden preview." } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledExactlyOnceWith("No hidden preview.", [], undefined));
  });

  it("blocks unsent chat context while allowing consumed provenance to move", () => {
    const draftOwner = conversation("draft-context-owner");
    const historyOwner = conversation("sent-context-owner");
    render(
      <>
        <Composer {...composerProps(draftOwner, {
          contextPackets: [contextPacket(draftOwner, null)],
        })} />
        <Composer {...composerProps(historyOwner, {
          contextPackets: [contextPacket(historyOwner, "sent-message")],
        })} />
      </>,
    );

    expect(prepareComposerDetachment(draftOwner.id)).toEqual({
      status: "blocked",
      blocker: "conversation-context",
      reason: "Send or remove shared chat context before moving this chat to a window.",
      draft: "",
    });
    expect(prepareComposerDetachment(historyOwner.id)).toEqual({ status: "ready", draft: "" });
  });

  it("removes handoff UI and opaque packet submission from chat-only composers", async () => {
    const current = conversation("chat-only-context-owner");
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      conversationContextHandoffEnabled: false,
      contextPackets: [contextPacket(current, null)],
      contextSources: [{
        conversationId: "44444444-4444-4444-8444-444444444444",
        conversationTitle: "Reviewed context",
        projectName: "Inertia",
        workspaceLabel: "/workspace/inertia",
        targetWorkspaceLabel: "/workspace/inertia",
        workspaceRelation: "same-workspace",
        archived: false,
      }],
      onConversationContextCommand: vi.fn(async () => ({
        type: "request.ok" as const,
        requestId: crypto.randomUUID(),
      })),
      onSend,
    })} />);

    expect(screen.queryByRole("button", {
      name: "Add context from another chat",
    })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: /From Reviewed context/u,
    })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Keep this popup scoped to its current chat." },
    });
    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "ready",
      draft: "Keep this popup scoped to its current chat.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect(onSend).toHaveBeenCalledWith(
      "Keep this popup scoped to its current chat.",
      [],
      undefined,
    );
  });

  it("reports attachment and file-reference blockers without losing the text draft", async () => {
    const attachmentOwner = conversation("attachment-owner");
    const referenceOwner = conversation("reference-owner");
    render(
      <>
        <section aria-label="Attachment owner">
          <Composer {...composerProps(attachmentOwner, {
            onChooseAttachments: async () => attachmentLease([
              attachment("pending"),
            ]),
          })} />
        </section>
        <section aria-label="Reference owner">
          <Composer {...composerProps(referenceOwner, {
            mentionResults: [{ path: "src/index.ts", kind: "file" }],
          })} />
        </section>
      </>,
    );
    const attachmentRegion = screen.getByRole("region", {
      name: "Attachment owner",
    });
    const referenceRegion = screen.getByRole("region", {
      name: "Reference owner",
    });

    fireEvent.change(within(attachmentRegion).getByRole("textbox", {
      name: "Message",
    }), { target: { value: "Keep this exact attachment draft" } });
    fireEvent.click(within(attachmentRegion).getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await within(attachmentRegion).findByText("pending.png");

    fireEvent.change(within(referenceRegion).getByRole("textbox", {
      name: "Message",
    }), { target: { value: "@src" } });
    fireEvent.click(await within(referenceRegion).findByRole("option", {
      name: /src\/index\.ts/u,
    }));

    expect(prepareComposerDetachment(attachmentOwner.id)).toEqual({
      status: "blocked",
      blocker: "attachments",
      reason: "Send or remove attachments before moving this chat to a window.",
      draft: "Keep this exact attachment draft",
    });
    expect(window.localStorage.getItem(`inertia:draft:${attachmentOwner.id}`))
      .toBe("Keep this exact attachment draft");
    expect(prepareComposerDetachment(referenceOwner.id)).toEqual({
      status: "blocked",
      blocker: "file-references",
      reason: "Remove file references before moving this chat to a window.",
      draft: "@src/index.ts ",
    });
  });

  it("blocks detachment while renderer-session queued media owns capabilities", () => {
    const current = conversation("queued-media-owner");
    render(<Composer {...composerProps(current)} />);
    const queuedAttachment: ChatAttachment = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "queued.png",
      path: "11111111-1111-4111-8111-111111111111",
      mimeType: "image/png",
      size: 128,
    };
    window.sessionStorage.setItem(
      composerMediaQueueKey(current.id),
      JSON.stringify([{
        id: "legacy-queued-media",
        content: "Move only after this sends",
        createdAt: "2026-08-21T10:00:00.000Z",
        attachments: [queuedAttachment],
      }]),
    );

    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "blocked",
      blocker: "attachments",
      reason: "Send or remove attachments before moving this chat to a window.",
      draft: "",
    });
  });

  it("queues three provider-wide media turns via the runtime queue without writing sessionStorage", async () => {
    const current = conversation("11111111-1111-4111-8111-111111111171");
    const attachments = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "first.png",
        path: "11111111-1111-4111-8111-111111111111",
        mimeType: "image/png" as const,
        size: 128,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "second.png",
        path: "22222222-2222-4222-8222-222222222222",
        mimeType: "image/png" as const,
        size: 128,
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        name: "third.png",
        path: "33333333-3333-4333-8333-333333333333",
        mimeType: "image/png" as const,
        size: 128,
      },
    ] satisfies ChatAttachment[];
    const onChooseAttachments = vi.fn()
      .mockResolvedValueOnce(attachmentLease([attachments[0]]))
      .mockResolvedValueOnce(attachmentLease([attachments[1]]))
      .mockResolvedValueOnce(attachmentLease([attachments[2]]));
    const onSend = vi.fn(async () => undefined);
    const onReleaseAttachment = vi.fn(async () => undefined);
    const entries: QueuedMessage[] = [];
    const onQueueCommand = vi.fn<QueueCommandRunner>(async (command): Promise<MessageQueueResult> => {
      if (command.type === "message.queue.enqueue") {
        if (entries.length >= 3) throw new Error("Queue is full.");
        const created: QueuedMessage = {
          id: command.payload.id,
          conversationId: current.id,
          content: command.payload.content,
          attachments: command.payload.attachments,
          state: "waiting",
          createdAt: "2026-11-26T00:00:00.000Z",
          error: null,
          turnId: null,
          userMessageId: null,
        };
        entries.push(created);
        return { kind: "message.queue", conversationId: current.id, entries: [...entries], receipt: created };
      }
      return { kind: "message.queue", conversationId: current.id, entries: [...entries], receipt: null };
    });
    const runningTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-before-media-queue",
      status: "running" as const,
      harnessId: "kimi-acp" as const,
    };
    const runningProps = {
      running: true,
      latestTurn: runningTurn,
      onChooseAttachments,
      onReleaseAttachment,
      onQueueCommand,
      onSend,
    };
    render(<Composer {...composerProps(current, runningProps)} />);
    const textbox = screen.getByRole("textbox", { name: "Message" });

    for (const [index, content] of ["A", "B", "C"].entries()) {
      fireEvent.click(screen.getByRole("button", { name: "Attach images or documents to queue" }));
      await screen.findByText(attachments[index].name);
      fireEvent.change(textbox, { target: { value: content } });
      fireEvent.keyDown(textbox, { key: "Tab" });
      await waitFor(() => expect(textbox).toHaveValue(""));
    }

    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    expect(window.sessionStorage.getItem(composerMediaQueueKey(current.id))).toBeNull();
    fireEvent.change(textbox, { target: { value: "D stays in the composer" } });
    fireEvent.keyDown(textbox, { key: "Tab" });
    expect(await screen.findByText("Queue is full.", { selector: ".status-detail" })).toBeVisible();
    expect(textbox).toHaveValue("D stays in the composer");

    const enqueued = onQueueCommand.mock.calls
      .filter(([cmd]) => cmd.type === "message.queue.enqueue")
      .slice(0, 3)
      .map(([cmd]) => {
        const payload = cmd.payload as { content: string; attachments: ChatAttachment[] };
        return [payload.content, payload.attachments];
      });
    expect(enqueued).toEqual([
      ["A", [attachments[0]]],
      ["B", [attachments[1]]],
      ["C", [attachments[2]]],
    ]);
    expect(onSend).not.toHaveBeenCalled();
    expect(onReleaseAttachment).not.toHaveBeenCalled();
  });

  it("queues an attachment-only image with safe fallback content", async () => {
    const current = conversation("11111111-1111-4111-8111-111111111172");
    const queuedImage: ChatAttachment = {
      id: "44444444-4444-4444-8444-444444444444",
      name: "inspect.png",
      path: "44444444-4444-4444-8444-444444444444",
      mimeType: "image/png",
      size: 128,
    };
    const onSend = vi.fn(async () => undefined);
    const entries: QueuedMessage[] = [];
    const onQueueCommand = vi.fn<QueueCommandRunner>(async (command): Promise<MessageQueueResult> => {
      if (command.type === "message.queue.enqueue") {
        const created: QueuedMessage = {
          id: command.payload.id,
          conversationId: current.id,
          content: command.payload.content,
          attachments: command.payload.attachments,
          state: "waiting",
          createdAt: "2026-11-26T00:00:00.000Z",
          error: null,
          turnId: null,
          userMessageId: null,
        };
        entries.push(created);
        return { kind: "message.queue", conversationId: current.id, entries: [...entries], receipt: created };
      }
      return { kind: "message.queue", conversationId: current.id, entries: [...entries], receipt: null };
    });
    const runningTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-before-media-only",
      status: "running" as const,
      harnessId: "cursor-acp" as const,
    };
    render(<Composer {...composerProps(current, {
      running: true,
      latestTurn: runningTurn,
      onChooseAttachments: async () => attachmentLease([queuedImage]),
      onQueueCommand,
      onSend,
    })} />);

    fireEvent.click(screen.getByRole("button", { name: "Attach images or documents to queue" }));
    await screen.findByText(queuedImage.name);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), {
      key: "Tab",
    });
    expect(await screen.findByText("Please inspect the attached image."))
      .toBeInTheDocument();
    expect(onQueueCommand).toHaveBeenCalledWith(expect.objectContaining({
      type: "message.queue.enqueue",
      payload: expect.objectContaining({
        conversationId: current.id,
        content: "Please inspect the attached image.",
        attachments: [queuedImage],
      }),
    }));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("blocks while a composer mutation is in flight", async () => {
    let finishSend!: () => void;
    const send = new Promise<void>((resolve) => {
      finishSend = resolve;
    });
    const current = conversation("sending-owner");
    render(<Composer {...composerProps(current, { onSend: () => send })} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Send before moving" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "blocked",
      blocker: "mutation-in-flight",
      reason: "Wait for the current composer action to finish before moving this chat to a window.",
      draft: "Send before moving",
    });

    await act(async () => finishSend());
  });

  it.each([
    ["detachment", "native selection"],
    ["docking", "drop"],
  ] as const)("blocks %s while a delayed %s import is in flight", async (
    transition,
    source,
  ) => {
    let finishImport!: (value: ComposerAttachmentImportLease) => void;
    const importing = new Promise<ComposerAttachmentImportLease>((resolve) => {
      finishImport = resolve;
    });
    const current = conversation(`${transition}-importing-attachment-owner`);
    render(<Composer {...composerProps(current, source === "native selection"
      ? { onChooseAttachments: () => importing }
      : { onImportAttachments: () => importing })} />);

    if (source === "native selection") {
      fireEvent.click(screen.getByRole("button", {
        name: "Attach images, documents, or spreadsheets",
      }));
    } else {
      fireEvent.drop(screen.getByLabelText("Message composer"), {
        dataTransfer: {
          files: [new File(["image"], "imported.png", { type: "image/png" })],
          types: ["Files"],
        },
      });
    }
    await screen.findByText("Adding attachments…", { selector: ".status-title" });

    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "blocked",
      blocker: "mutation-in-flight",
      reason: "Wait for the current composer action to finish before moving this chat to a window.",
      draft: "",
    });

    await act(async () => finishImport(attachmentLease([
      attachment("imported"),
    ])));
    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "blocked",
      blocker: "attachments",
      reason: "Send or remove attachments before moving this chat to a window.",
      draft: "",
    });
  });

  it("blocks a pending model-route mutation", async () => {
    const current = conversation("route-owner");
    current.modelSelection = providerNativeModelSelection({
      providerId: "codex",
      modelId: "codex-route",
      alias: "Codex Route",
      reasoningEffort: "high",
    });
    current.model = "codex-route";
    current.reasoningEffort = "high";
    current.continuationIdentity = versionedContinuationIdentityForSelection(
      current.modelSelection,
      null,
      false,
      "a".repeat(64),
    );
    current.providerSessionId = "codex-session";
    const catalogState = {
      freshness: "fresh" as const,
      provenance: "provider" as const,
      updatedAt: "2026-08-20T08:00:00.000Z",
      lastAttemptedAt: "2026-08-20T08:00:00.000Z",
      refreshing: false,
    };
    const codexProvider: ProviderInfo = {
      ...provider,
      models: [{
        id: "codex-route",
        label: "Codex Route",
        description: "Current route",
        isDefault: true,
        inputModalities: ["text"],
        reasoningOptions: [{ value: "high", label: "High", description: "" }],
        defaultReasoningEffort: "high",
      }],
      metadataState: { models: catalogState, rateLimits: catalogState },
    };
    codexProvider.models.push({
      ...codexProvider.models[0]!,
      id: "codex-next",
      label: "Codex Next",
      isDefault: false,
    });
    let finishUpdate!: () => void;
    const update = new Promise<void>((resolve) => {
      finishUpdate = resolve;
    });
    const onUpdateConversation = vi.fn(() => update);
    render(<Composer {...composerProps(current, {
      providers: [codexProvider],
      onUpdateConversation,
      latestTurnSummary: {
        id: "turn-source",
        runId: "run-source",
        status: "completed",
        providerId: "codex",
        harnessId: current.modelSelection.harnessId,
        backendProfileId: current.modelSelection.backendProfileId,
        modelSelection: current.modelSelection,
        continuationIdentity: current.continuationIdentity,
        model: current.modelSelection.modelId,
        reasoningEffort: "high",
        requestedAt: current.createdAt,
        startedAt: current.createdAt,
        completedAt: current.updatedAt,
        terminalReason: null,
        updatedAt: current.updatedAt,
      },
    })} />);

    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Codex, 3 models" }));
    const destination = screen.getByTitle("Codex Next").closest("button");
    if (!destination) throw new Error("Expected the destination model route.");
    fireEvent.click(destination);
    await waitFor(() => expect(onUpdateConversation).toHaveBeenCalledOnce());

    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "blocked",
      blocker: "mutation-in-flight",
      reason: "Wait for the current composer action to finish before moving this chat to a window.",
      draft: "",
    });

    await act(async () => finishUpdate());
    expect(prepareComposerDetachment(current.id)).toEqual({
      status: "ready",
      draft: "",
    });
  });
});

describe("Antigravity ACP image attachments", () => {
  it("allows images and reviewed screenshots on Antigravity ACP", async () => {
    const current: Conversation = {
      ...conversation("antigravity-images"),
      providerId: "antigravity",
      modelSelection: providerNativeModelSelection({ providerId: "antigravity" }),
    };
    const notes: ChatAttachment = {
      id: "notes",
      name: "notes.txt",
      path: "/private/tmp/notes.txt",
      mimeType: "text/plain",
      size: 64,
    };
    const onChooseAttachments = vi.fn<React.ComponentProps<typeof Composer>["onChooseAttachments"]>(
      async () => attachmentLease([attachment("diagram"), notes]),
    );
    const bridge = window.inertia;
    const platform = Object.getOwnPropertyDescriptor(window.navigator, "platform");
    Object.defineProperty(window.navigator, "platform", { configurable: true, value: "Linux x86_64" });
    window.inertia = {
      ...bridge,
      snapshot: vi.fn(async () => ({ enabled: true, shortcut: "both-shift" as const, available: true, permission: "granted" as const, message: null })),
      onSnapshot: () => () => undefined,
    };
    try {
      render(<Composer {...composerProps(current, { onChooseAttachments })} />);
      expect(await screen.findByRole("button", { name: "Take reviewed screenshot" })).toBeEnabled();
      expect(screen.getByRole("textbox", { name: "Message" }).getAttribute("placeholder"))
        .toBe("Ask anything. @ files, / commands");
      fireEvent.click(screen.getByRole("button", {
        name: "Attach images, documents, or spreadsheets",
      }));
      await waitFor(() => expect(onChooseAttachments).toHaveBeenCalledWith("all"));
      expect(await screen.findByText("diagram.png")).toBeTruthy();
      expect(screen.getByText("notes.txt")).toBeTruthy();
    } finally {
      window.inertia = bridge;
      if (platform) Object.defineProperty(window.navigator, "platform", platform);
    }
  });
});
