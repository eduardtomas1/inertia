import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Profiler, useState } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AgentSkillSummary,
  ChatAttachment,
  Conversation,
  MessageSendAcceptance,
  ProviderInfo,
  PromptPreset,
  ServerEvent,
} from "../../src/shared/contracts";
import {
  versionedContinuationIdentityForSelection,
  providerNativeModelSelection,
} from "../../src/shared/model-routing";
import { KIMI_EXPLICIT_COMPACTION_UNAVAILABLE_REASON } from "../../src/shared/provider";
import { Composer } from "../../src/renderer/src/components/Composer";
import {
  DRAFT_PERSISTENCE_DELAY_MS,
  DRAFT_PERSISTENCE_MAX_WAIT_MS,
} from "../../src/renderer/src/components/composer/Composer";

import {
  composerQueueKey,
} from "../../src/renderer/src/components/composer/composerQueuedPrompts";
import type { QueueCommandRunner } from "../../src/renderer/src/components/composer/runtimeQueueClient";
import { announceRuntimeQueueChanged } from "../../src/renderer/src/components/composer/runtimeQueueEvents";
import type { MessageQueueResult, QueuedMessage } from "../../src/shared/queued-messages";
import type { PromptPresetCommandRunner } from "../../src/renderer/src/components/composer/types";
import { useAppRuntimeActions } from "../../src/renderer/src/hooks/useAppRuntimeActions";
import { useDesktopTools } from "../../src/renderer/src/hooks/useDesktopTools";
import { RuntimeCommandError } from "../../src/renderer/src/utils/connectionMessages";
import type { ComposerAttachmentImportLease } from "../../src/renderer/src/utils/composerAttachments";
import { readPromptStash } from "../../src/renderer/src/utils/promptStash";
import { COMPOSER_ACTION_STALE_FALLBACK_MS } from "../../src/renderer/src/utils/composerPrimaryAction";

import { composerProps, conversation, deferred, openComposerTools, provider } from "./composer-fixtures";
import { WatcherContext } from "../../src/renderer/src/components/watcher/watcherContext";
import { WATCHER_ID, link, surfaceModel } from "./watcher-fixtures";
import { findStatusError, queryStatusError, statusError } from "./support/status-surface";

function attachment(id: string): ChatAttachment {
  return {
    id,
    name: `${id}.png`,
    path: `/private/tmp/${id}.png`,
    mimeType: "image/png",
    size: 128,
  };
}

function attachmentLease(
  attachments: ChatAttachment[],
  commit: ComposerAttachmentImportLease["commit"] = async () => undefined,
  cancel: ComposerAttachmentImportLease["cancel"] = async () => undefined,
): ComposerAttachmentImportLease {
  return { attachments, commit, cancel };
}

function promptPreset(id: string, position = 0): PromptPreset {
  return {
    id,
    name: "Lifecycle review",
    body: "Review this change for lifecycle races.",
    route: null,
    position,
    revision: 1,
    createdAt: "2026-08-10T10:00:00.000Z",
    updatedAt: "2026-08-10T10:00:00.000Z",
  };
}



async function waitForComposerSendEnhancement(): Promise<void> {
  await waitFor(() => expect(
    screen.getByRole("button", { name: "Send message" }),
  ).toHaveAttribute("data-motion-state", "send"), { timeout: 5_000 });
}



afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("composer asynchronous ownership", () => {
  it("returns scratch actions to the editor without stealing a later focus choice", async () => {
    render(<>
      <Composer {...composerProps(conversation("scratch-focus"))} />
      <textarea aria-label="Other chat draft" defaultValue="Neighbour draft" />
    </>);
    const input = screen.getByRole("textbox", { name: "Message" });
    const neighbour = screen.getByRole("textbox", { name: "Other chat draft" });
    const nextFrame = async (): Promise<void> => {
      await act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
    };
    fireEvent.change(input, { target: { value: "Owned scratch prompt" } });
    openComposerTools();
    fireEvent.click(await screen.findByRole("button", { name: "Scratch prompts" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Save current prompt/u }));
    expect(input).toHaveFocus();
    neighbour.focus();
    await nextFrame();
    expect(neighbour).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Scratch prompts, 1 saved" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Owned scratch prompt/u }));
    expect(input).toHaveValue("Owned scratch prompt");
    expect(input).toHaveFocus();
    neighbour.focus();
    await nextFrame();
    expect(neighbour).toHaveFocus();
    expect(neighbour).toHaveValue("Neighbour draft");
  });

  it("keeps send feedback as motion before yielding the same control to Stop", async () => {
    const current = conversation("conversation-accepted-motion");
    const sent = deferred<MessageSendAcceptance>();
    const view = render(<Composer {...composerProps(current, {
      onSend: () => sent.promise,
    })} />);
    await waitForComposerSendEnhancement();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Animate only definite acceptance" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const primary = screen.getByRole("button", { name: "Sending message" });
    expect(primary.querySelector("[data-icon-state]"))
      .toHaveAttribute("data-icon-state", "sending");

    await act(async () => sent.resolve({
      kind: "message.accepted",
      conversationId: current.id,
      turnId: "turn-accepted-motion",
      userMessageId: "message-accepted-motion",
      disposition: "new-turn",
    }));
    expect(screen.getByRole("button", { name: "Sending message" }))
      .toBe(primary);
    expect(primary.querySelector("[data-icon-state]"))
      .toHaveAttribute("data-icon-state", "sending");

    view.rerender(<Composer {...composerProps(current, {
      running: true,
      onSend: () => sent.promise,
    })} />);
    expect(screen.getByRole("button", { name: "Stop agent" })).toBe(primary);
    expect(primary.querySelector("[data-icon-state]"))
      .toHaveAttribute("data-icon-state", "stop");
  });



  function createQueueStub(conversationId: string) {
    let entries: QueuedMessage[] = [];
    let revision = 0;
    const onQueueCommand = vi.fn<QueueCommandRunner>(async (command): Promise<MessageQueueResult> => {
      if (command.type === "message.queue.enqueue") {
        revision += 1;
        const created: QueuedMessage = {
          id: command.payload.id, conversationId, content: command.payload.content,
          attachments: command.payload.attachments, state: "waiting",
          createdAt: "2026-11-26T00:00:00.000Z", error: null, turnId: null, userMessageId: null,
        };
        entries = [...entries, created];
        return { kind: "message.queue", conversationId, entries, receipt: created, revision };
      }
      return { kind: "message.queue", conversationId, entries, receipt: null, revision };
    });
    return { onQueueCommand, drain: () => { entries = []; revision += 1; return revision; } };
  }

  it("queues with Tab via the runtime queue and clears the row when push invalidation drains it", async () => {
    const current = conversation("11111111-1111-4111-8111-111111111181");
    const onSend = vi.fn(async () => undefined);
    const { onQueueCommand, drain } = createQueueStub(current.id);
    const runningTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-before-queue", status: "running" as const, harnessId: "codex-app-server" as const,
    };
    const view = render(<Composer {...composerProps(current, { running: true, latestTurn: runningTurn, onQueueCommand, onSend })} />);
    const textbox = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(textbox, { target: { value: "Run the release checks next" } });
    fireEvent.keyDown(textbox, { key: "Tab" });

    await waitFor(() => expect(textbox).toHaveValue(""));
    const queue = await screen.findByRole("list", { name: "Queued messages" });
    expect(within(queue).getByText("Run the release checks next")).toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(composerQueueKey(current.id))).toBeNull();

    // Server drains the entry after the turn completes and pushes queue invalidation.
    const nextRevision = drain();
    view.rerender(<Composer {...composerProps(current, { latestTurn: { ...runningTurn, status: "completed" }, onQueueCommand, onSend })} />);
    await act(async () => { announceRuntimeQueueChanged(current.id, nextRevision); });

    await waitFor(() => expect(screen.queryByRole("list", { name: "Queued messages" })).not.toBeInTheDocument());
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps queued prompts after a failed turn", async () => {
    const current = conversation("11111111-1111-4111-8111-111111111182");
    const onSend = vi.fn(async () => undefined);
    const { onQueueCommand } = createQueueStub(current.id);
    const runningTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-before-failure", status: "running" as const, harnessId: "codex-app-server" as const,
    };
    const view = render(<Composer {...composerProps(current, { running: true, latestTurn: runningTurn, onQueueCommand, onSend })} />);
    const textbox = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(textbox, { target: { value: "Keep this for retry" } });
    fireEvent.keyDown(textbox, { key: "Tab" });
    const queue = await screen.findByRole("list", { name: "Queued messages" });
    expect(within(queue).getByText("Keep this for retry")).toBeInTheDocument();

    view.rerender(<Composer {...composerProps(current, { latestTurn: { ...runningTurn, status: "failed" }, onQueueCommand, onSend })} />);
    await act(async () => Promise.resolve());

    expect(onSend).not.toHaveBeenCalled();
    expect(within(screen.getByRole("list", { name: "Queued messages" })).getByText("Keep this for retry")).toBeInTheDocument();
  });

  it("autocompletes a discovered skill invocation and sends transcript-faithful text", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => undefined);
    const selectedSkill: AgentSkillSummary = {
      id: "skill-security-review",
      conversationId: "conversation-skill",
      name: "security-review",
      description: "Review the repository security posture.",
      shortDescription: "Review security posture",
      scope: "repo",
      enabled: true,
      source: "codex-native",
    };
    render(<Composer {...composerProps(conversation("conversation-skill"), {
      skills: [selectedSkill],
      skillsCapability: {
        kind: "codex-native",
        available: true,
        label: "Codex skills",
      },
      onSend,
    })} />);
    const textbox = screen.getByRole("textbox", { name: "Message" });
    await user.type(textbox, "Please $sec");
    const suggestions = await screen.findByRole("listbox", {
      name: "Skill suggestions",
    });
    expect(within(suggestions).getByRole("option", {
      name: /\$security-review/u,
    })).toHaveAttribute("aria-selected", "true");
    await user.click(within(suggestions).getByRole("option", {
      name: /\$security-review/u,
    }));

    expect(textbox).toHaveValue("Please $security-review ");
    expect(textbox).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(
      "Please $security-review",
      [],
      undefined,
    ));
  });

  it("commits the composer once per typed character", async () => {
    const user = userEvent.setup();
    let commits = 0;
    render(<Profiler id="composer" onRender={() => { commits += 1; }}>
      <Composer {...composerProps(conversation("keystroke-commits"))} />
    </Profiler>);
    const textbox = screen.getByRole("textbox", { name: "Message" });
    await user.click(textbox);
    await user.keyboard("warm ");
    await act(async () => {
      await vi.dynamicImportSettled();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    commits = 0;
    const typed = "steady typing";
    await user.keyboard(typed);
    expect(textbox).toHaveValue(`warm ${typed}`);
    expect(commits).toBe(typed.length);
  });

  it.each([
    ["codex", "ultra"], ["claude", "max"], ["cursor", "high"],
    ["kimi", "high"], ["opencode", "xhigh"], ["antigravity", "xhigh"],
  ] as const)("animates only the supported maximum on %s", (providerId, maximum) => {
    const active = conversation(`maximum-${providerId}`);
    active.providerId = providerId;
    active.modelSelection = providerNativeModelSelection({ providerId, modelId: "provider-default", reasoningEffort: maximum });
    const props = composerProps(active);
    props.providers = [{ ...props.providers[0]!, id: providerId, models: [{
      id: "native-model", label: "Native model", description: "", isDefault: true,
      inputModalities: ["text"], defaultReasoningEffort: "low",
      reasoningOptions: ["low", maximum].map((value) => ({ value, label: value, description: "" })),
    }] }];
    const view = render(<Composer {...props} />);
    expect(screen.getByRole("region", { name: "Message composer" })).toHaveAttribute("data-maximum-reasoning", "true");
    view.rerender(<Composer {...props} conversation={{ ...active, modelSelection: { ...active.modelSelection, reasoningEffort: "low" } }} />);
    expect(screen.getByRole("region", { name: "Message composer" })).not.toHaveAttribute("data-maximum-reasoning");
  });

  it("accepts visible skill completions from the editor without sending raw fragments", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => undefined);
    const availableSkills: AgentSkillSummary[] = [
      {
        id: "skill-security-review",
        conversationId: "conversation-skill-keyboard",
        name: "security-review",
        description: "Review the repository security posture.",
        shortDescription: "Review security posture",
        scope: "repo",
        enabled: true,
        source: "codex-native",
      },
      {
        id: "skill-security-fix",
        conversationId: "conversation-skill-keyboard",
        name: "security-fix",
        description: "Fix reviewed security findings.",
        shortDescription: "Fix security findings",
        scope: "repo",
        enabled: true,
        source: "codex-native",
      },
    ];
    render(<Composer {...composerProps(conversation("conversation-skill-keyboard"), {
      skills: availableSkills,
      skillsCapability: {
        kind: "codex-native",
        available: true,
        label: "Codex skills",
      },
      onSend,
    })} />);
    const editor = screen.getByRole("textbox", { name: "Message" });
    await user.type(editor, "$security");
    const suggestions = await screen.findByRole("listbox", {
      name: "Skill suggestions",
    });
    expect(editor).toHaveAttribute("role", "combobox");

    fireEvent.keyDown(editor, { key: "ArrowDown" });
    await waitFor(() => expect(within(suggestions).getByRole("option", {
      name: /\$security-fix/u,
    })).toHaveAttribute("aria-selected", "true"));
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(editor).toHaveValue("$security-fix ");
    expect(onSend).not.toHaveBeenCalled();

    await user.clear(editor);
    await user.type(editor, "$sec");
    await screen.findByRole("listbox", { name: "Skill suggestions" });
    fireEvent.keyDown(editor, { key: "Tab" });
    expect(editor).toHaveValue("$security-review ");
    expect(editor).toHaveFocus();
    expect(onSend).not.toHaveBeenCalled();

    await user.clear(editor);
    await user.type(editor, "$sec");
    await screen.findByRole("listbox", { name: "Skill suggestions" });
    fireEvent.keyDown(editor, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Skill suggestions" }))
      .not.toBeInTheDocument();
    expect(editor).toHaveValue("$sec");
    expect(onSend).not.toHaveBeenCalled();

    // Selecting in the middle of a draft replaces the whole partial token,
    // including its suffix to the right of the caret, and preserves the prose.
    fireEvent.change(editor, { target: { value: "Use $security-old for this review" } });
    (editor as HTMLTextAreaElement).setSelectionRange(8, 8);
    fireEvent.select(editor);
    await screen.findByRole("listbox", { name: "Skill suggestions" });
    fireEvent.keyDown(editor, { key: "Tab" });
    expect(editor).toHaveValue("Use $security-review for this review");
    expect(editor).toHaveFocus();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("accepts file mentions from the keyboard and restores editor focus after clicks", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(conversation("conversation-file-mention"), {
      mentionResults: [
        { path: "src/first.ts", kind: "file" },
        { path: "src/second.ts", kind: "file" },
      ],
      onSend,
    })} />);
    const editor = screen.getByRole("textbox", { name: "Message" });
    await user.type(editor, "@src");
    const suggestions = await screen.findByRole("listbox", {
      name: "Project files",
    });
    expect(editor).toHaveAttribute("role", "combobox");
    expect(editor).toHaveAttribute("aria-controls", suggestions.id);

    fireEvent.keyDown(editor, { key: "ArrowDown" });
    expect(within(suggestions).getByRole("option", {
      name: /src\/second\.ts/u,
    })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(editor).toHaveValue("@src/second.ts ");
    expect(onSend).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(editor).toHaveFocus();

    await user.clear(editor);
    await user.type(editor, "@src");
    fireEvent.click(await screen.findByRole("option", {
      name: /src\/first\.ts/u,
    }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(editor).toHaveValue("@src/first.ts ");
    expect(editor).toHaveFocus();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("presents a two-tier editor and keyboard-navigable grouped control rail", async () => {
    const current = conversation("composer-two-tier-control-rail");
    render(<Composer {...composerProps(current)} />);
    const composer = screen.getByRole("region", { name: "Message composer" });
    const input = within(composer).getByRole("textbox", { name: "Message" });
    const toolbar = within(composer).getByRole("group", {
      name: "Composer controls",
    });

    expect(input.compareDocumentPosition(toolbar)
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    openComposerTools(toolbar);
    expect(within(toolbar).getByRole("group", { name: "Add context" }))
      .toBeInTheDocument();
    expect(within(toolbar).getByRole("group", {
      name: "Model and run settings",
    })).toBeInTheDocument();
    expect(within(toolbar).getByRole("group", {
      name: "Usage",
    })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Keep every control reachable" } });
    const attach = within(within(composer).getByRole("group", { name: "Attach" })).getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    });
    const presets = await within(toolbar).findByRole("button", {
      name: "Prompt presets",
    });
    const send = within(within(composer).getByRole("group", { name: "Message actions" }))
      .getByRole("button", { name: "Send message" });
    const model = within(toolbar).getByRole("button", { name: /^Choose model\./u });
    const usage = within(toolbar).getByRole("group", { name: "Usage" });
    const precedes = (first: Element, second: Element): boolean =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(precedes(input, toolbar)).toBe(true);
    expect(toolbar).toContainElement(attach);
    expect(toolbar).toContainElement(send);
    expect(precedes(model, usage)).toBe(true);
    expect(precedes(usage, presets)).toBe(true);
    expect(precedes(presets, attach)).toBe(true);
    expect(precedes(attach, send)).toBe(true);
    attach.focus();
    await userEvent.setup().tab();
    expect(attach).not.toHaveFocus();
    expect(toolbar.contains(document.activeElement)).toBe(true);
    expect(presets).not.toHaveAttribute("tabindex", "-1");
    expect(attach).not.toHaveAttribute("tabindex", "-1");
    expect(send).not.toHaveAttribute("tabindex", "-1");
  });

  it("compacts with optional focus text without sending a chat turn", async () => {
    const current = conversation("07070707-0707-4707-8707-070707070707");
    const operation = deferred<{
      message: string;
      instructionForwarded: boolean;
    }>();
    const onCompact = vi.fn(() => operation.promise);
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, { onCompact, onSend })} />);
    const input = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(input, {
      target: { value: "/compact remember exactly how retrieval works" },
    });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCompact).toHaveBeenCalledWith(
      "remember exactly how retrieval works",
    );
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText("Compacting context…", { selector: ".status-title" })).toBeVisible();
    expect(input).toHaveAttribute("readonly");

    operation.resolve({
      message: "Context compacted with the focus instruction.",
      instructionForwarded: true,
    });
    await waitFor(() => expect(input).toHaveValue(""));
    expect(screen.getByText("Context compacted with the focus instruction.", { selector: ".status-detail" }))
      .toBeVisible();
  });

  it("refuses /compact for Kimi Code and says why in the command menu", async () => {
    const current = {
      ...conversation("07070707-0707-4707-8707-070707070708"),
      providerId: "kimi" as const,
      modelSelection: providerNativeModelSelection({ providerId: "kimi" }),
    };
    const onCompact = vi.fn(async () => ({ message: "Compacted.", instructionForwarded: false }));
    render(<Composer {...composerProps(current, { onCompact })} />);
    const input = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(input, { target: { value: "/com" } });
    expect(await screen.findByText(`Unavailable: ${KIMI_EXPLICIT_COMPACTION_UNAVAILABLE_REASON}`))
      .toBeInTheDocument();
    fireEvent.change(input, { target: { value: "/compact keep the plan" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(statusError())
      .toHaveTextContent(KIMI_EXPLICIT_COMPACTION_UNAVAILABLE_REASON));
    expect(onCompact).not.toHaveBeenCalled();
    expect(input).toHaveValue("/compact keep the plan");
  });

  it("settles the hidden compaction owner without touching the active draft", async () => {
    const first = conversation("17171717-1717-4717-8717-171717171717");
    const second = conversation("27272727-2727-4727-8727-272727272727");
    const operation = deferred<{
      message: string;
      instructionForwarded: boolean;
    }>();
    const onCompact = vi.fn(() => operation.promise);
    const view = render(<Composer {...composerProps(first, { onCompact })} />);
    const firstInput = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(firstInput, { target: { value: "/compact" } });
    fireEvent.keyDown(firstInput, { key: "Enter" });
    expect(screen.getByText("Compacting context…", { selector: ".status-title" })).toBeVisible();

    window.localStorage.setItem(
      `inertia:draft:${second.id}`,
      "Second chat draft",
    );
    view.rerender(<Composer {...composerProps(second, { onCompact })} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Second chat draft"));

    await act(async () => operation.resolve({
      message: "First chat context compacted.",
      instructionForwarded: false,
    }));
    expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Second chat draft");
    expect(screen.queryByText("First chat context compacted."))
      .not.toBeInTheDocument();

    view.rerender(<Composer {...composerProps(first, { onCompact })} />);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue(""));
    expect(screen.queryByText("Compacting context…"))
      .not.toBeInTheDocument();
    expect(screen.getByText("First chat context compacted.", { selector: ".status-detail" })).toBeVisible();
  });

  it("does not start a second compaction after returning to a pending owner", async () => {
    const first = conversation("57575757-5757-4757-8757-575757575757");
    const second = conversation("67676767-6767-4767-8767-676767676767");
    const operation = deferred<{
      message: string;
      instructionForwarded: boolean;
    }>();
    const onCompact = vi.fn(() => operation.promise);
    const view = render(<Composer {...composerProps(first, { onCompact })} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/compact" },
    });
    fireEvent.keyDown(screen.getByLabelText("Message"), {
      key: "Enter",
    });

    view.rerender(<Composer {...composerProps(second, { onCompact })} />);
    view.rerender(<Composer {...composerProps(first, { onCompact })} />);
    await waitFor(() => expect(screen.getByLabelText("Message"))
      .toHaveValue("/compact"));
    fireEvent.keyDown(screen.getByLabelText("Message"), {
      key: "Enter",
    });
    expect(onCompact).toHaveBeenCalledTimes(1);

    await act(async () => operation.resolve({
      message: "Original compaction completed.",
      instructionForwarded: false,
    }));
    await waitFor(() => expect(screen.getByText("Original compaction completed.", { selector: ".status-detail" }))
      .toBeVisible());
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("settles a hidden compaction failure only on its owning chat", async () => {
    const first = conversation("37373737-3737-4737-8737-373737373737");
    const second = conversation("47474747-4747-4747-8747-474747474747");
    const operation = deferred<ServerEvent>();
    const setActionError = vi.fn();
    const RuntimeComposer = ({ owner }: { owner: Conversation }) => {
      const actions = useAppRuntimeActions({
        sendCommand: () => operation.promise,
        refreshDetail: vi.fn(),
        setBusyAction: vi.fn(),
        setActionError,
      });
      return <Composer {...composerProps(owner, {
        onCompact: async (instruction) =>
          await actions.compactConversation(owner.id, instruction),
      })} />;
    };
    const view = render(<RuntimeComposer owner={first} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/compact" },
    });
    fireEvent.keyDown(screen.getByLabelText("Message"), {
      key: "Enter",
    });

    view.rerender(<RuntimeComposer owner={second} />);
    await act(async () => operation.reject(new Error("First chat failed")));
    expect(screen.queryByText("First chat failed")).not.toBeInTheDocument();
    expect(setActionError).not.toHaveBeenCalled();

    view.rerender(<RuntimeComposer owner={first} />);
    expect(screen.queryByText("Compacting context…"))
      .not.toBeInTheDocument();
    expect(screen.getByText("First chat failed", { selector: ".status-detail" })).toBeVisible();
  });

  it("runs the uniquely matched partial compact command without sending it", async () => {
    const current = conversation("08080808-0808-4808-8808-080808080808");
    const onCompact = vi.fn(async () => ({
      message: "Context compacted.",
      instructionForwarded: false,
    }));
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, { onCompact, onSend })} />);
    const input = screen.getByLabelText("Message");

    fireEvent.change(input, { target: { value: "/comp" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    await waitFor(() => expect(onCompact).toHaveBeenCalledWith(undefined));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps the compact command when attached context makes it unsafe", async () => {
    const current = conversation("06060606-0606-4606-8606-060606060606");
    const onCompact = vi.fn(async () => ({
      message: "Context compacted.",
      instructionForwarded: false,
    }));
    render(<Composer {...composerProps(current, {
      onCompact,
      promptContext: "Selected diff context",
    })} />);
    const input = screen.getByLabelText("Message");

    fireEvent.change(input, { target: { value: "/compact" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCompact).not.toHaveBeenCalled();
    expect(input).toHaveValue("/compact");
    expect(statusError()).toHaveTextContent(
      "Remove attachments or context",
    );
  });

  it("never turns a compact command into an active-run follow-up", async () => {
    const current = conversation("05050505-0505-4505-8505-050505050505");
    const onCompact = vi.fn(async () => ({
      message: "Context compacted.",
      instructionForwarded: false,
    }));
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      running: true,
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        harnessId: "codex-app-server",
      },
      onCompact,
      onSend,
    })} />);
    const input = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(input, {
      target: { value: "/compact preserve the retrieval implementation" },
    });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCompact).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(input).toHaveValue(
      "/compact preserve the retrieval implementation",
    );
    expect(statusError()).toHaveTextContent(
      "Wait for the current provider turn",
    );
  });

  it("selects image-only media and sends an attachment-only active follow-up", async () => {
    const current = conversation("15151515-1515-4515-8515-151515151515");
    const selected = attachment("follow-up-reference");
    const chooseAttachments = vi.fn(async () => attachmentLease([selected]));
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      running: true,
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        harnessId: "opencode-sdk",
      },
      onChooseAttachments: chooseAttachments,
      onSend,
    })} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach follow-up images",
    }));
    await screen.findByText("follow-up-reference.png");
    expect(chooseAttachments).toHaveBeenCalledExactlyOnceWith("images");

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), {
      key: "Enter",
    });
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(
      "Please inspect the attached image.",
      [selected],
      undefined,
    ));
    await waitFor(() => expect(screen.queryByText("follow-up-reference.png"))
      .not.toBeInTheDocument());
  });

  it.each(["initial", "follow-up"] as const)(
    "keeps Attach unavailable while an active turn's %s send still blocks imports",
    async (mode) => {
      const current = conversation(`attachment-admission-${mode}`);
      const sent = deferred<void>();
      const imported = attachment(`after-${mode}-send`);
      const commit = vi.fn(async () => undefined);
      const onImportAttachments = vi.fn(async () => attachmentLease([imported], commit));
      const onChooseAttachments = vi.fn(async () => null);
      const onSend = vi.fn(() => sent.promise);
      const props = composerProps(current, {
        running: mode === "follow-up",
        latestTurn: {
          ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
          harnessId: "codex-app-server",
        },
        onSend, onImportAttachments, onChooseAttachments,
      });
      const view = render(<Composer {...props} />);
      const input = screen.getByRole("textbox", { name: "Message" });
      fireEvent.change(input, { target: { value: "Hold this send" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
      if (mode === "initial") {
        // Running clears the local latch while the external send remains pending.
        view.rerender(<Composer {...props} running sending />);
      }
      const attach = screen.getByRole("button", { name: "Attach follow-up images" });
      const files = [new File(["image"], "source.png", { type: "image/png" })];
      fireEvent.paste(input, { clipboardData: { files } });
      fireEvent.click(attach);
      expect(onImportAttachments).not.toHaveBeenCalled();
      expect(onChooseAttachments).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Stop agent" })).toBeEnabled();
      expect(attach).toBeDisabled();

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await act(async () => sent.resolve());
      if (mode === "follow-up") expect(attach).toBeEnabled();
      else expect(attach).toBeDisabled();
      view.rerender(<Composer {...props} running sending={false} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(COMPOSER_ACTION_STALE_FALLBACK_MS); });
      vi.useRealTimers();
      expect(attach).toBeEnabled();
      fireEvent.paste(input, { clipboardData: { files } });
      await waitFor(() => expect(commit).toHaveBeenCalledExactlyOnceWith([imported.id]));
      expect(onImportAttachments).toHaveBeenCalledExactlyOnceWith(files);
      expect(screen.getByText(imported.name)).toBeVisible();
    },
  );

  it("returns the editor as soon as an active follow-up is acknowledged", async () => {
    const current = conversation("71717171-7171-4171-8171-717171717171");
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      running: true,
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        id: "running-turn",
        status: "running",
        harnessId: "codex-app-server",
      },
      onSend,
    })} />);
    const input = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Also rename the file." } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    await waitFor(() => expect(input.value).toBe(""));

    fireEvent.change(input, { target: { value: "One more thing." } });
    expect(input.readOnly).toBe(false);
  });

  it("keeps a non-image attachment in an unsent draft when the next turn starts", async () => {
    const current = conversation("73737373-7373-4373-8373-737373737373");
    const document: ChatAttachment = {
      ...attachment("next-turn-spec"),
      name: "spec.pdf",
      mimeType: "application/pdf",
    };
    const onReleaseAttachment = vi.fn(async () => undefined);
    const latestTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "finished-turn",
      status: "completed" as const,
      harnessId: "codex-app-server" as const,
    };
    const props = composerProps(current, {
      running: false,
      latestTurn,
      onReleaseAttachment,
      onImportAttachments: async () => attachmentLease([document]),
    });
    const view = render(<Composer {...props} />);
    const input = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Read this spec next." } });
    fireEvent.paste(input, { clipboardData: { files: [new File(["%PDF"], "spec.pdf", { type: "application/pdf" })] } });
    await screen.findByRole("button", { name: "Remove attachment spec.pdf" });

    view.rerender(<Composer {...props} running latestTurn={{ ...latestTurn, id: "queued-turn", status: "running" }} />);

    expect(screen.getByRole("button", { name: "Remove attachment spec.pdf" })).toBeVisible();
    expect(onReleaseAttachment).not.toHaveBeenCalled();
    expect(input.value).toBe("Read this spec next.");
  });

  it("explains why Enter does not send a document draft once the next turn starts", async () => {
    const current = conversation("74747474-7474-4474-8474-747474747474");
    const document: ChatAttachment = {
      ...attachment("next-turn-Enter"),
      name: "spec.pdf",
      mimeType: "application/pdf",
    };
    const onSend = vi.fn(async () => undefined);
    const latestTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "finished-turn",
      status: "completed" as const,
      harnessId: "codex-app-server" as const,
    };
    const props = composerProps(current, {
      running: false,
      latestTurn,
      onSend,
      onImportAttachments: async () => attachmentLease([document]),
    });
    const view = render(<Composer {...props} />);
    const input = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Read this spec next." } });
    fireEvent.paste(input, { clipboardData: { files: [new File(["%PDF"], "spec.pdf", { type: "application/pdf" })] } });
    await screen.findByRole("button", { name: "Remove attachment spec.pdf" });
    view.rerender(<Composer {...props} running latestTurn={{ ...latestTurn, id: "queued-turn", status: "running" }} />);

    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);

    expect(await findStatusError()).toHaveTextContent(
      "Follow-ups while the agent is working support images only.",
    );
    expect(onSend).not.toHaveBeenCalled();
    expect(input.value).toBe("Read this spec next.");
    expect(screen.getByRole("button", { name: "Remove attachment spec.pdf" })).toBeVisible();
  });

  it("lets Tab leave a document draft once the next turn starts", async () => {
    const current = conversation("75757575-7575-4575-8575-757575757575");
    const document: ChatAttachment = {
      ...attachment("next-turn-tab-leaves"),
      name: "spec.pdf",
      mimeType: "application/pdf",
    };
    const onSend = vi.fn(async () => undefined);
    const latestTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "finished-turn",
      status: "completed" as const,
      harnessId: "codex-app-server" as const,
    };
    const props = composerProps(current, {
      running: false,
      latestTurn,
      onSend,
      onImportAttachments: async () => attachmentLease([document]),
    });
    const view = render(<Composer {...props} />);
    const input = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Read this spec next." } });
    fireEvent.paste(input, { clipboardData: { files: [new File(["%PDF"], "spec.pdf", { type: "application/pdf" })] } });
    await screen.findByRole("button", { name: "Remove attachment spec.pdf" });
    view.rerender(<Composer {...props} running latestTurn={{ ...latestTurn, id: "queued-turn", status: "running" }} />);

    expect(input).toHaveAttribute("placeholder", "Follow up. / commands");
    expect(fireEvent.keyDown(input, { key: "Tab" })).toBe(true);

    expect(queryStatusError()).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    expect(input.value).toBe("Read this spec next.");
    expect(screen.getByRole("button", { name: "Remove attachment spec.pdf" })).toBeVisible();
  });

  it("keeps non-image media unavailable during an active follow-up", async () => {
    const current = conversation("16161616-1616-4616-8616-161616161616");
    const document: ChatAttachment = {
      ...attachment("unsafe-document"),
      name: "unsafe-document.pdf",
      mimeType: "application/pdf",
    };
    const onSend = vi.fn(async () => undefined);
    const onReleaseAttachment = vi.fn(async () => undefined);
    const cancel = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      running: true,
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        harnessId: "claude-agent-sdk",
      },
      onChooseAttachments: async () => attachmentLease(
        [document],
        undefined,
        cancel,
      ),
      onReleaseAttachment,
      onSend,
    })} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach follow-up images",
    }));
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(onReleaseAttachment).not.toHaveBeenCalled();
    expect(screen.queryByText("unsafe-document.pdf")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send queued message now" }))
      .not.toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps /plan and /build unavailable in an attached watcher's composer", async () => {
    const current = conversation(WATCHER_ID);
    const onUpdateConversation = vi.fn(async () => undefined);
    render(
      <WatcherContext.Provider value={surfaceModel({ watchers: [link()] })}>
        <Composer {...composerProps(current, { onUpdateConversation })} />
      </WatcherContext.Provider>,
    );
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "/b" } });
    expect(await screen.findByRole("option", { name: /\/build/u })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "/p" } });
    expect(await screen.findByRole("option", { name: /\/plan/u })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onUpdateConversation).not.toHaveBeenCalled();
  });

  it("names an attached watcher's locked run settings in its composer", () => {
    const current = conversation(WATCHER_ID);
    const view = render(
      <WatcherContext.Provider value={surfaceModel({ watchers: [link()] })}>
        <Composer {...composerProps(current)} />
      </WatcherContext.Provider>,
    );
    expect(view.container.querySelector('[data-composer-setting="run-lock"]')).toHaveTextContent(/^Read-only watcher$/u);
    expect(screen.queryByRole("button", { name: /^Choose project access/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Choose work mode/u })).not.toBeInTheDocument();
    view.rerender(
      <WatcherContext.Provider value={surfaceModel({ watchers: [] })}>
        <Composer {...composerProps(current)} />
      </WatcherContext.Provider>,
    );
    expect(view.container.querySelector('[data-composer-setting="run-lock"]')).toBeNull();
  });

  it("gives a watcher with chat access the ordinary mode and access menus", async () => {
    const current = conversation(WATCHER_ID);
    const onUpdateConversation = vi.fn(async () => undefined);
    const view = render(
      <WatcherContext.Provider value={surfaceModel({ watchers: [link({ readOnly: false })] })}>
        <Composer {...composerProps(current, { onUpdateConversation })} />
      </WatcherContext.Provider>,
    );
    expect(view.container.querySelector('[data-composer-setting="run-lock"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Choose project access/u }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Full access/u }));
    await waitFor(() => expect(onUpdateConversation).toHaveBeenCalledWith({ accessMode: "full" }));
    fireEvent.click(screen.getByRole("button", { name: /^Choose work mode/u }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Plan/u }));
    await waitFor(() => expect(onUpdateConversation).toHaveBeenCalledWith({ interactionMode: "plan" }));
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "/b" } });
    expect(await screen.findByRole("option", { name: /\/build/u })).toBeEnabled();
  });

  it("keeps /compact available in an attached watcher's composer", async () => {
    const current = conversation(WATCHER_ID);
    render(
      <WatcherContext.Provider value={surfaceModel({ watchers: [link()] })}>
        <Composer {...composerProps(current)} />
      </WatcherContext.Provider>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "/c" } });
    expect(await screen.findByRole("option", { name: /\/compact/u })).toBeEnabled();
  });

  it("opens goal and folder resume flows directly from slash commands", async () => {
    const current = conversation("08080808-0808-4808-8808-080808080808");
    const onOpenResume = vi.fn();
    render(<Composer {...composerProps(current, {
      running: true,
      onOpenResume,
      goal: {
        workflow: null,
        loading: false,
        busy: false,
        error: "Goal state is unavailable in this fixture.",
        onRetry: async () => undefined,
        onSetGoal: async () => undefined,
        onClearGoal: async () => undefined,
      },
    })} />);

    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "/" } });
    const commands = await screen.findByRole("listbox", { name: "Composer commands" });
    expect(within(commands).getByRole("group", { name: "Built-in" })).toBeInTheDocument();
    expect(within(commands).getByRole("group", { name: "Provider" })).toBeInTheDocument();
    expect(commands).not.toHaveTextContent("Built-in");
    expect(commands.querySelector(".composer-command-group-label")).toBeNull();
    expect(commands).toHaveTextContent("/goal");
    expect(commands).toHaveTextContent("/compact");
    expect(commands).toHaveTextContent("/resume");
    expect(screen.getByRole("option", { name: /\/goal/u }))
      .toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /\/plan/u })).toBeEnabled();
    expect(screen.getByRole("option", { name: /\/build/u })).toBeEnabled();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /\/plan/u }))
      .toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /\/build/u }))
      .toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /\/calling/u }))
      .toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /\/resume/u }))
      .toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenResume).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("");

    fireEvent.change(input, { target: { value: "/goal" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await act(async () => { await import("../../src/renderer/src/components/ChatGoalControl"); });
    expect(await screen.findByRole("region", { name: "Goal" })).toBeVisible();
    expect(input).toHaveValue("");
  });

  it("opens the resume picker as a floating command layer", async () => {
    const current = conversation("09090909-0909-4909-8909-090909090909");
    const onOpenResume = vi.fn();
    const onResumeConversation = vi.fn();
    const resumeOptions = [
      {
        projectId: current.projectId,
        projectName: "Inertia",
        conversationId: "resume-first",
        conversationTitle: "First provider chat",
        availability: {
          kind: "available" as const,
          resume: {
            providerId: "codex" as const,
            providerLabel: "Codex",
            sessionId: "11111111-1111-4111-8111-111111111111",
          },
          reason: null,
        },
      },
      {
        projectId: current.projectId,
        projectName: "Inertia",
        conversationId: "resume-second",
        conversationTitle: "Second provider chat",
        availability: {
          kind: "available" as const,
          resume: {
            providerId: "codex" as const,
            providerLabel: "Codex",
            sessionId: "22222222-2222-4222-8222-222222222222",
          },
          reason: null,
        },
      },
    ];
    render(<Composer {...composerProps(current, {
      onOpenResume,
      onResumeConversation,
      resumeOptions,
    })} />);

    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "/resume" } });
    fireEvent.keyDown(input, { key: "Tab" });

    // This surface is intentionally lazy behind Suspense; a loaded Windows
    // suite can exceed Testing Library's default one-second module wait.
    const region = await screen.findByRole("region", {
      name: "Resume a provider chat",
    }, { timeout: 5_000 });
    expect(region.parentElement).toHaveClass("composer-command-layer");
    expect(region).toHaveClass("composer-command-menu");
    expect(input).toHaveValue("");
    const search = screen.getByRole("searchbox", {
      name: "Search resumable chats",
    });
    await waitFor(() => expect(search).toHaveFocus());
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(onResumeConversation).toHaveBeenCalledExactlyOnceWith("resume-second");
    expect(onOpenResume).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("region", {
      name: "Resume a provider chat",
    })).not.toBeInTheDocument());
    await waitFor(() => expect(input).toHaveFocus());
  });

  it("keeps the inline goal visible when another workspace control receives focus", async () => {
    const current = conversation("18181818-1818-4818-8818-181818181818");
    render(
      <>
        <Composer {...composerProps(current, {
          goal: {
            workflow: null,
            loading: false,
            busy: false,
            error: "Goal state is unavailable in this fixture.",
            onRetry: async () => undefined,
            onSetGoal: async () => undefined,
            onClearGoal: async () => undefined,
          },
        })} />
        <button type="button">Open another pane</button>
      </>,
    );

    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "/goal" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("region", { name: "Goal" })).toBeVisible();

    const outside = screen.getByRole("button", { name: "Open another pane" });
    fireEvent.pointerDown(outside);
    outside.focus();

    expect(screen.getByRole("region", { name: "Goal" })).toBeVisible();
    expect(outside).toHaveFocus();
  });

  it("submits reasoning as a complete selection and keeps the control open on failure", async () => {
    const current = conversation("09090909-0909-4909-8909-090909090909");
    current.modelSelection = providerNativeModelSelection({
      providerId: "codex",
      modelId: "gpt-route",
      alias: "GPT Route",
      reasoningEffort: "medium",
    });
    current.model = "gpt-route";
    current.reasoningEffort = "medium";
    const reasoningProvider: ProviderInfo = {
      ...provider,
      models: [{
        id: "gpt-route",
        label: "GPT Route",
        description: "A model with authoritative reasoning choices",
        isDefault: true,
        inputModalities: ["text"],
        reasoningOptions: [
          { value: "medium", label: "Medium", description: "Balanced" },
          { value: "high", label: "High", description: "Deep" },
        ],
        defaultReasoningEffort: "medium",
      }],
    };
    const update = deferred<void>();
    const onUpdateConversation = vi.fn(() => update.promise);
    render(<Composer {...composerProps(current, {
      providers: [reasoningProvider],
      onUpdateConversation,
    })} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Choose reasoning level. Current level: Medium.",
    }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /High/u }));

    expect(onUpdateConversation).toHaveBeenCalledExactlyOnceWith({
      modelSelection: {
        ...current.modelSelection,
        reasoningEffort: "high",
      },
    });
    expect(screen.getByRole("menu", { name: "Reasoning level" }))
      .toBeInTheDocument();

    await act(async () => update.reject(new Error("Reasoning update rejected")));
    expect(screen.getByRole("menu", { name: "Reasoning level" }))
      .toBeInTheDocument();
    expect(statusError()).toHaveTextContent(
      "Reasoning update rejected",
    );
  });

  it("shows Fast mode only for advertised models and persists the exact native value", async () => {
    const current = conversation("composer-fast-mode");
    current.modelSelection = providerNativeModelSelection({
      providerId: "codex",
      modelId: "gpt-fast",
    });
    current.model = "gpt-fast";
    const fastProvider: ProviderInfo = {
      ...provider,
      models: [{
        id: "gpt-fast",
        label: "GPT Fast",
        description: "A model with an advertised service tier",
        isDefault: true,
        inputModalities: ["text"],
        reasoningOptions: [],
        defaultReasoningEffort: "",
        fastMode: {
          providerValue: "priority",
          label: "Fast",
          description: "Faster responses with increased usage.",
          isDefault: false,
        },
      }],
    };
    const onUpdateConversation = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, {
      providers: [fastProvider],
      onUpdateConversation,
    })} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Choose response speed. Current speed: Standard.",
    }));
    expect(await screen.findByRole("menuitemradio", { name: /Standard/u }))
      .toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Fast/u }));

    await waitFor(() => expect(onUpdateConversation).toHaveBeenCalledWith({
      modelSelection: {
        ...current.modelSelection,
        providerOptions: { fastMode: "priority" },
      },
    }));
  });

  it("preserves a saved Fast identity when provider metadata becomes unavailable", async () => {
    const current = conversation("composer-fast-metadata-unavailable");
    current.modelSelection = providerNativeModelSelection({
      providerId: "codex",
      modelId: "gpt-fast",
      providerOptions: { fastMode: "priority" },
    });
    current.model = "gpt-fast";
    const onPromptPresetCommand = vi.fn<PromptPresetCommandRunner>(
      () => Promise.resolve(),
    );
    render(<Composer {...composerProps(current, {
      onPromptPresetCommand,
    })} />);
    const input = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(input, { target: { value: "Stash this Fast prompt" } });
    openComposerTools();
    fireEvent.click(screen.getByRole("button", { name: "Scratch prompts" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Save current prompt/u }));
    expect(readPromptStash(window.localStorage, current.id)[0]?.route.fastMode).toBe(true);

    fireEvent.change(input, { target: { value: "Preset this Fast prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Prompt presets" }));
    fireEvent.click(await screen.findByRole("button", { name: "Create a preset" }));
    fireEvent.click(screen.getByRole("checkbox", {
      name: /Limit to current model route/u,
    }));
    fireEvent.click(screen.getByRole("button", { name: "Save preset" }));

    await waitFor(() => expect(onPromptPresetCommand).toHaveBeenCalledTimes(1));
    expect(onPromptPresetCommand.mock.calls[0]?.[1]).toMatchObject({
      type: "prompt-preset.create",
      payload: {
        route: { fastMode: true },
      },
    });
  });

  it("keeps the draft and switches the chat in place when choosing another provider", async () => {
    const current = conversation("route-source");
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
      updatedAt: "2026-08-01T00:00:00.000Z",
      lastAttemptedAt: "2026-08-01T00:00:00.000Z",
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
    const claudeProvider: ProviderInfo = {
      ...codexProvider,
      id: "claude",
      label: "Claude",
      models: [{
        ...codexProvider.models[0]!,
        id: "claude-route",
        label: "Claude Route",
        description: "Destination route",
      }],
    };
    const onUpdateConversation = vi.fn<(update: unknown) => Promise<void>>(async () => undefined);
    render(<Composer {...composerProps(current, {
      providers: [codexProvider, claudeProvider],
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
      onUpdateConversation,
    })} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Carry this exact text." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Choose model/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Claude, 2 models" }));
    const claudeRoute = screen.getByTitle("Claude Route").closest("button");
    if (!claudeRoute) throw new Error("Expected the Claude route action.");
    fireEvent.click(claudeRoute);

    await waitFor(() => expect(onUpdateConversation).toHaveBeenCalledOnce());
    expect(onUpdateConversation).toHaveBeenCalledWith(expect.objectContaining({
      providerId: "claude",
      modelSelection: expect.objectContaining({ harnessId: "claude-agent-sdk", modelId: "claude-route" }),
    }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Carry this exact text.");
  });

  it("makes the leading draft durable, bounds trailing loss, and flushes ownership boundaries", async () => {
    vi.useFakeTimers();
    const first = conversation("10101010-1010-4010-8010-101010101010");
    const second = conversation("20202020-2020-4020-8020-202020202020");
    window.localStorage.setItem(
      `inertia:draft:${second.id}`,
      "Owned by the second chat",
    );
    const view = render(<Composer {...composerProps(first)} />);
    const editor = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(editor, { target: { value: "a" } });
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`)).toBe("a");
    fireEvent.change(editor, { target: { value: "ab" } });
    fireEvent.change(editor, { target: { value: "abc" } });
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`)).toBe("a");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DRAFT_PERSISTENCE_DELAY_MS - 1);
    });
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`)).toBe("a");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`)).toBe("abc");

    fireEvent.change(editor, { target: { value: "continuous-0" } });
    for (let index = 1; index < 5; index += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      fireEvent.change(editor, { target: { value: `continuous-${index}` } });
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        DRAFT_PERSISTENCE_MAX_WAIT_MS - (4 * 200) - 1,
      );
    });
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`)).toBe("abc");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`))
      .toBe("continuous-4");

    fireEvent.change(editor, { target: { value: "flush on switch" } });
    view.rerender(<Composer {...composerProps(second)} />);
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`))
      .toBe("flush on switch");
    expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Owned by the second chat");

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "flush before unload" },
    });
    window.dispatchEvent(new Event("beforeunload"));
    expect(window.localStorage.getItem(`inertia:draft:${second.id}`))
      .toBe("flush before unload");

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "flush on unmount" },
    });
    view.unmount();
    expect(window.localStorage.getItem(`inertia:draft:${second.id}`))
      .toBe("flush on unmount");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns conversation-update failures to the control that initiated them", async () => {
    const request = deferred<ServerEvent>();
    const setActionError = vi.fn();
    const hook = renderHook(() => useAppRuntimeActions({
      sendCommand: () => request.promise,
      refreshDetail: vi.fn(),
      setBusyAction: vi.fn(),
      setActionError,
    }));

    const update = hook.result.current.updateConversationById(
      "19191919-1919-4919-8919-191919191919",
      { accessMode: "auto-edit" },
    );
    const rejection = expect(update).rejects.toThrow(
      "Runtime rejected access",
    );
    await act(async () => request.reject(new Error("Runtime rejected access")));

    await rejection;
    expect(setActionError).toHaveBeenCalledWith("Runtime rejected access");
  });

  it("leaves compaction failures with the conversation-owned composer notice", async () => {
    const request = deferred<ServerEvent>();
    const setActionError = vi.fn();
    const setBusyAction = vi.fn();
    const hook = renderHook(() => useAppRuntimeActions({
      sendCommand: () => request.promise,
      refreshDetail: vi.fn(),
      setBusyAction,
      setActionError,
    }));

    const compaction = hook.result.current.compactConversation(
      "49494949-4949-4949-8949-494949494949",
    );
    const rejection = expect(compaction).rejects.toThrow("Compaction failed");
    await act(async () => request.reject(new Error("Compaction failed")));

    await rejection;
    expect(setActionError).not.toHaveBeenCalled();
    expect(setBusyAction).not.toHaveBeenCalled();
  });

  it("prepares and settles the exact attachment handoff around message send", async () => {
    const prepareAttachmentHandoff = vi.fn(async () => undefined);
    const finishAttachmentHandoff = vi.fn(async () => undefined);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { prepareAttachmentHandoff, finishAttachmentHandoff },
    });
    const sendCommand = vi.fn(async (command) => ({
      type: "request.result" as const,
      requestId: command.requestId,
      result: {
        kind: "message.accepted" as const,
        conversationId: "19191919-1919-4919-8919-191919191919",
        turnId: "29292929-2929-4929-8929-292929292929",
        userMessageId: "39393939-3939-4939-8939-393939393939",
        disposition: "new-turn" as const,
      },
    }));
    const hook = renderHook(() => useAppRuntimeActions({
      sendCommand,
      refreshDetail: vi.fn(),
      setBusyAction: vi.fn(),
      setActionError: vi.fn(),
    }));
    const selected = attachment("49494949-4949-4949-8949-494949494949");

    await act(async () => {
      await hook.result.current.sendMessageToConversation(
        "19191919-1919-4919-8919-191919191919",
        "Inspect this image.",
        [selected],
      );
    });

    const sent = sendCommand.mock.calls[0]![0];
    expect(prepareAttachmentHandoff).toHaveBeenCalledWith({
      requestId: sent.requestId,
      attachmentIds: [selected.id],
    });
    expect(sendCommand).toHaveBeenCalledAfter(prepareAttachmentHandoff);
    expect(finishAttachmentHandoff).toHaveBeenCalledWith(sent.requestId);
  });

  it.each([
    { delivery: "rejected" as const, finishes: true },
    { delivery: "ambiguous" as const, finishes: false },
  ])("settles a $delivery attachment send handoff truthfully", async ({
    delivery,
    finishes,
  }) => {
    const prepareAttachmentHandoff = vi.fn(async () => undefined);
    const finishAttachmentHandoff = vi.fn(async () => undefined);
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { prepareAttachmentHandoff, finishAttachmentHandoff },
    });
    const hook = renderHook(() => useAppRuntimeActions({
      sendCommand: vi.fn(async () => {
        throw new RuntimeCommandError("send failed", delivery);
      }),
      refreshDetail: vi.fn(),
      setBusyAction: vi.fn(),
      setActionError: vi.fn(),
    }));

    await expect(hook.result.current.sendMessageToConversation(
      "19191919-1919-4919-8919-191919191919",
      "Inspect this image.",
      [attachment("49494949-4949-4949-8949-494949494949")],
    )).rejects.toThrow("send failed");

    expect(prepareAttachmentHandoff).toHaveBeenCalledOnce();
    expect(finishAttachmentHandoff).toHaveBeenCalledTimes(finishes ? 1 : 0);
  });

  it("keeps access changes pending until the runtime acknowledges them", async () => {
    const update = deferred<void>();
    const onUpdateConversation = vi.fn(() => update.promise);
    render(<Composer {...composerProps(
      conversation("20202020-2020-4020-8020-202020202020"),
      { onUpdateConversation },
    )} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Choose project access. Current access: Supervised.",
    }));
    expect(screen.getByText(
      "Use this provider's restricted mode and native approvals",
    )).toBeInTheDocument();
    expect(screen.getByText(
      "Allow edits; other actions follow the provider's policy",
    )).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitemradio", {
      name: /Auto-accept edits/,
    }));

    expect(onUpdateConversation).toHaveBeenCalledExactlyOnceWith({
      accessMode: "auto-edit",
    });
    expect(screen.getByRole("menuitemradio", {
      name: /Auto-accept edits/,
    })).toBeDisabled();

    await act(async () => update.reject(new Error("Access update rejected")));

    expect(await findStatusError()).toHaveTextContent(
      "Access update rejected",
    );
    expect(screen.getByRole("menuitemradio", {
      name: /Auto-accept edits/,
    })).not.toBeDisabled();
  });

  it("cancels a late attachment picker lease instead of moving it to another chat", async () => {
    const first = conversation("22222222-2222-4222-8222-222222222222");
    const second = conversation("33333333-3333-4333-8333-333333333333");
    const picked = deferred<ComposerAttachmentImportLease>();
    const release = vi.fn(async () => undefined);
    const cancel = vi.fn(async () => undefined);
    const view = render(<Composer {...composerProps(first, {
      onChooseAttachments: () => picked.promise,
      onReleaseAttachment: release,
    })} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    view.rerender(<Composer {...composerProps(second, {
      onChooseAttachments: () => picked.promise,
      onReleaseAttachment: release,
    })} />);
    await act(async () => picked.resolve(attachmentLease(
      [attachment("late-picker")],
      undefined,
      cancel,
    )));

    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(release).not.toHaveBeenCalled();
    expect(screen.queryByText("late-picker.png")).toBeNull();
  });

  it("rechecks active-turn authority after the image picker settles", async () => {
    const current = conversation("23232323-2323-4323-8323-232323232323");
    const picked = deferred<ComposerAttachmentImportLease>();
    const release = vi.fn(async () => undefined);
    const cancel = vi.fn(async () => undefined);
    const overrides = {
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        harnessId: "codex-app-server" as const,
      },
      onChooseAttachments: () => picked.promise,
      onReleaseAttachment: release,
    };
    const view = render(<Composer {...composerProps(current, overrides)} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    view.rerender(<Composer {...composerProps(current, {
      ...overrides,
      running: true,
    })} />);
    await act(async () => picked.resolve(attachmentLease(
      [attachment("stale-picker-mode")],
      undefined,
      cancel,
    )));

    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(release).not.toHaveBeenCalled();
    expect(screen.queryByText("stale-picker-mode.png")).not.toBeInTheDocument();
  });

  it("rejects a late picker lease after the active turn changes without waiting for passive effects", async () => {
    const current = conversation("24242424-2424-4424-8424-242424242424");
    const picked = deferred<{
      batchId: string;
      attachments: readonly ChatAttachment[];
    }>();
    const cancelAttachmentImport = vi.fn(async () => {
      throw new Error("Attachment cleanup failed safely.");
    });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        selectAttachments: vi.fn(() => picked.promise),
        cancelAttachmentImport,
      },
    });
    const turn = (id: string) => ({
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id,
      status: "running" as const,
      harnessId: "codex-app-server" as const,
    });
    function Harness({ turnId }: { turnId: string }) {
      const [error, setError] = useState<string | null>(null);
      const desktop = useDesktopTools({ setActionError: setError });
      return <>
        {error ? <div role="alert">{error}</div> : null}
        <Composer {...composerProps(current, {
          running: true,
          latestTurn: turn(turnId),
          onChooseAttachments: desktop.chooseComposerAttachments,
        })} />
      </>;
    }
    const view = render(<Harness turnId="turn-a" />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach follow-up images",
    }));
    view.rerender(<Harness turnId="turn-b" />);
    await act(async () => picked.resolve({
      batchId: "24242424-2424-4424-8424-242424242425",
      attachments: [attachment("late-turn-picker")],
    }));

    await waitFor(() => expect(cancelAttachmentImport).toHaveBeenCalledOnce());
    expect(await screen.findByText("Attachments could not be rolled back safely.")).toHaveAttribute("role", "alert");
    expect(screen.getByRole("button", {
      name: "Attach follow-up images",
    })).toBeEnabled();
    expect(screen.queryByText("late-turn-picker.png")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: "Preview attachment late-turn-picker.png",
    })).not.toBeInTheDocument();
  });

  it("rejects a late picker lease when the same active turn changes harness", async () => {
    const current = conversation("25252525-2525-4525-8525-252525252525");
    const picked = deferred<ComposerAttachmentImportLease>();
    const cancel = vi.fn(async () => undefined);
    const activeTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-same-id",
      status: "running" as const,
      harnessId: "codex-app-server" as const,
    };
    const overrides = {
      running: true,
      latestTurn: activeTurn,
      onChooseAttachments: () => picked.promise,
    };
    const view = render(<Composer {...composerProps(current, overrides)} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach follow-up images",
    }));
    view.rerender(<Composer {...composerProps(current, {
      ...overrides,
      latestTurn: { ...activeTurn, harnessId: "opencode-sdk" },
    })} />);
    await act(async () => picked.resolve(attachmentLease(
      [attachment("late-harness-picker")],
      undefined,
      cancel,
    )));

    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(screen.queryByText("late-harness-picker.png"))
      .not.toBeInTheDocument();
  });

  it("releases only unsent attachments before the renderer reloads", async () => {
    const release = vi.fn(async () => undefined);
    const view = render(<Composer {...composerProps(
      conversation("12121212-1212-4212-8212-121212121212"),
      {
        onChooseAttachments: async () => attachmentLease([
          attachment("held-before-reload"),
        ]),
        onReleaseAttachment: release,
      },
    )} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("held-before-reload.png");
    window.dispatchEvent(new Event("beforeunload"));

    await waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(
      "held-before-reload",
    ));
    view.unmount();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("cancels a late privileged import after the composer unmounts", async () => {
    const imported = deferred<{
      attachments: ChatAttachment[];
      commit: (adoptedIds: readonly string[]) => Promise<void>;
      cancel: () => Promise<void>;
    }>();
    const release = vi.fn(async () => undefined);
    const cancel = vi.fn(async () => undefined);
    const view = render(<Composer {...composerProps(
      conversation("44444444-4444-4444-8444-444444444444"),
      {
        onImportAttachments: () => imported.promise,
        onReleaseAttachment: release,
      },
    )} />);

    fireEvent.drop(screen.getByLabelText("Message composer"), {
      dataTransfer: {
        files: [new File(["image"], "source.png", { type: "image/png" })],
        types: ["Files"],
      },
    });
    view.unmount();
    await act(async () => imported.resolve({
      attachments: [attachment("late-import")],
      commit: vi.fn(async () => undefined),
      cancel,
    }));

    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(release).not.toHaveBeenCalled();
  });

  it("commits only the privileged attachment subset synchronously adopted by Composer", async () => {
    const existing = attachment("existing-import");
    const accepted = attachment("accepted-import");
    const duplicate = { ...existing };
    const acknowledgement = deferred<void>();
    const commit = vi.fn(async () => await acknowledgement.promise);
    const cancel = vi.fn(async () => undefined);
    render(<Composer {...composerProps(
      conversation("45454545-4545-4545-8545-454545454545"),
      {
        onChooseAttachments: async () => attachmentLease([existing]),
        onImportAttachments: async () => ({
          attachments: [duplicate, accepted],
          commit,
          cancel,
        }),
      },
    )} />);
    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText(existing.name);

    fireEvent.drop(screen.getByLabelText("Message composer"), {
      dataTransfer: {
        files: [new File(["image"], "source.png", { type: "image/png" })],
        types: ["Files"],
      },
    });

    await waitFor(() => expect(commit).toHaveBeenCalledExactlyOnceWith([
      accepted.id,
    ]));
    const acceptedRow = screen.getByText(accepted.name).closest("li");
    const existingRow = screen.getByText(existing.name).closest("li");
    expect(acceptedRow).toHaveAttribute("data-attachment-pending", "true");
    expect(acceptedRow?.querySelector("img")).toBeNull();
    expect(acceptedRow?.querySelector("[data-preview-source]"))
      .toBeNull();
    expect(existingRow?.querySelector("img")).not.toBeNull();
    await act(async () => acknowledgement.resolve());
    await waitFor(() => expect(acceptedRow)
      .not.toHaveAttribute("data-attachment-pending"));
    expect(acceptedRow?.querySelector("img")).not.toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    expect(screen.getByText(accepted.name)).toBeInTheDocument();
    expect(screen.getAllByText(existing.name)).toHaveLength(1);
  });

  it.each(["picker", "drop"] as const)("keeps distinct same-metadata reports in a %s adoption and send", async (source) => {
    const reports = ["profit", "loss"].map((id) => ({
      ...attachment(id), name: "report.txt", mimeType: "text/plain" as const, size: 12,
    }));
    const commit = vi.fn(async () => undefined);
    const lease = attachmentLease(reports, commit);
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(conversation(`reports-${source}`), {
      onChooseAttachments: async () => lease,
      onImportAttachments: async () => lease,
      onSend,
    })} />);
    if (source === "picker") {
      fireEvent.click(screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" }));
    } else {
      fireEvent.drop(screen.getByLabelText("Message composer"), { dataTransfer: {
        files: ["Profit: +100", "Profit: -100"].map((content) => new File([content], "report.txt", { type: "text/plain" })),
        types: ["Files"],
      } });
    }
    await waitFor(() => expect(commit).toHaveBeenCalledExactlyOnceWith(["profit", "loss"]));
    expect(screen.getAllByRole("button", { name: "Preview attachment report.txt" })).toHaveLength(2);
    expect(queryStatusError()).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Compare both reports." } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Compare both reports.", reports, undefined));
  });

  it("reports count-limited drops and byte-limited picker adoption", async () => {
    const full = ["first", "second", ...Array.from({ length: 6 }, (_, index) => `extra-${index}`)].map((id) => ({
      ...attachment(id), size: 10 * 1024 * 1024,
    }));
    const commit = vi.fn(async () => undefined);
    const cancel = vi.fn(async () => undefined);
    const choose = vi.fn().mockResolvedValueOnce(attachmentLease(full))
      .mockResolvedValueOnce(attachmentLease([attachment("too-large")], commit, cancel));
    const importFiles = vi.fn(async () => attachmentLease([]));
    render(<Composer {...composerProps(conversation("attachment-limits"), {
      onChooseAttachments: choose, onImportAttachments: importFiles,
    })} />);
    const picker = screen.getByRole("button", { name: "Attach images, documents, or spreadsheets" });
    fireEvent.click(picker);
    await screen.findByText("second.png");
    await waitFor(() => expect(picker).toBeEnabled());
    fireEvent.click(picker);
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(commit).not.toHaveBeenCalled();
    expect(statusError()).toHaveTextContent("up to 100 files");
    expect(screen.queryByText("too-large.png")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove attachment first.png" }));
    expect(queryStatusError()).not.toBeInTheDocument();
    const files = Array.from({ length: 100 }, (_, index) => new File(["image"], `${index}.png`, { type: "image/png" }));
    fireEvent.drop(screen.getByLabelText("Message composer"), { dataTransfer: { files, types: ["Files"] } });
    await waitFor(() => expect(importFiles).toHaveBeenCalledWith(files.slice(0, 93)));
    expect(statusError()).toHaveTextContent("Some files were not attached.");
  });

  it.each([
    [false, true],
    [true, false],
  ])("removes an acknowledged import after running authority changes from %s to %s", async (
    initialRunning,
    nextRunning,
  ) => {
    const imported = attachment(`authority-${initialRunning}-${nextRunning}`);
    const acknowledgement = deferred<void>();
    const release = vi.fn(async () => undefined);
    const overrides = {
      running: initialRunning,
      latestTurn: {
        ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
        harnessId: "codex-app-server" as const,
      },
      onImportAttachments: async () => attachmentLease(
        [imported],
        vi.fn(async () => await acknowledgement.promise),
      ),
      onReleaseAttachment: release,
    };
    const current = conversation("47474747-4747-4747-8747-474747474747");
    const view = render(<Composer {...composerProps(current, overrides)} />);

    fireEvent.drop(screen.getByLabelText("Message composer"), {
      dataTransfer: {
        files: [new File(["image"], "source.png", { type: "image/png" })],
        types: ["Files"],
      },
    });
    await screen.findByText(imported.name);
    view.rerender(<Composer {...composerProps(current, {
      ...overrides,
      running: nextRunning,
    })} />);
    await act(async () => acknowledgement.resolve());

    await waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(
      imported.id,
    ));
    expect(screen.queryByText(imported.name)).not.toBeInTheDocument();
  });

  it("removes an acknowledged import when the active turn is replaced while still running", async () => {
    const imported = attachment("same-running-turn-change");
    const acknowledgement = deferred<void>();
    const release = vi.fn(async () => undefined);
    const activeTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "active-turn-a",
      status: "running" as const,
      harnessId: "codex-app-server" as const,
    };
    const overrides = {
      running: true,
      latestTurn: activeTurn,
      onImportAttachments: async () => attachmentLease(
        [imported],
        vi.fn(async () => await acknowledgement.promise),
      ),
      onReleaseAttachment: release,
    };
    const current = conversation("47474747-4747-4747-8747-474747474748");
    const view = render(<Composer {...composerProps(current, overrides)} />);

    fireEvent.drop(screen.getByLabelText("Message composer"), {
      dataTransfer: {
        files: [new File(["image"], "source.png", { type: "image/png" })],
        types: ["Files"],
      },
    });
    await screen.findByText(imported.name);
    view.rerender(<Composer {...composerProps(current, {
      ...overrides,
      latestTurn: { ...activeTurn, id: "active-turn-b" },
    })} />);
    await act(async () => acknowledgement.resolve());

    await waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(
      imported.id,
    ));
    expect(screen.queryByText(imported.name)).not.toBeInTheDocument();
  });

  it("removes tentatively adopted attachments when privileged acknowledgement fails", async () => {
    const imported = attachment("failed-ack-import");
    const acknowledgement = deferred<void>();
    const commit = vi.fn(async () => await acknowledgement.promise);
    const cancel = vi.fn(async () => undefined);
    const release = vi.fn(async () => undefined);
    render(<Composer {...composerProps(
      conversation("46464646-4646-4646-8646-464646464646"),
      {
        onImportAttachments: async () => ({
          attachments: [imported],
          commit,
          cancel,
        }),
        onReleaseAttachment: release,
      },
    )} />);

    fireEvent.drop(screen.getByLabelText("Message composer"), {
      dataTransfer: {
        files: [new File(["image"], "source.png", { type: "image/png" })],
        types: ["Files"],
      },
    });

    await screen.findByText(imported.name);
    expect(screen.getByText(imported.name).closest("li")?.querySelector("img"))
      .toBeNull();
    expect(screen.getByRole("button", {
      name: `Preview attachment ${imported.name}`,
    })).toBeDisabled();
    expect(screen.getByRole("button", {
      name: `Remove attachment ${imported.name}`,
    })).toBeDisabled();
    await act(async () => acknowledgement.reject(
      new Error("acknowledgement failed"),
    ));
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    expect(screen.queryByText(imported.name)).not.toBeInTheDocument();
    expect(release).not.toHaveBeenCalled();
  });

  it("surfaces and consumes a rejected cancel when no privileged attachment is adopted", async () => {
    const current = conversation("48484848-4848-4848-8848-484848484848");
    const imported = {
      id: "48484848-4848-4848-8848-484848484849",
      name: "blocked-document.pdf",
      path: "opaque",
      mimeType: "application/pdf",
      size: 5,
    } satisfies ChatAttachment;
    const cancelAttachmentImport = vi.fn(async () => {
      throw new Error("Attachment rollback could not be confirmed.");
    });
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        beginAttachmentImport: vi.fn(async () =>
          "48484848-4848-4848-8848-484848484850"),
        importAttachments: vi.fn(async () => [imported]),
        cancelAttachmentImport,
      },
    });
    function Harness() {
      const [error, setError] = useState<string | null>(null);
      const desktop = useDesktopTools({ setActionError: setError });
      return <>
        {error ? <div role="alert">{error}</div> : null}
        <Composer {...composerProps(current, {
          running: true,
          latestTurn: {
            ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
            id: "turn-zero-adoption",
            status: "running",
            harnessId: "codex-app-server",
          },
          onImportAttachments: desktop.importComposerAttachments,
        })} />
      </>;
    }
    render(<Harness />);

    fireEvent.drop(screen.getByLabelText("Message composer"), {
      dataTransfer: {
        files: [new File(["image"], "source.png", { type: "image/png" })],
        types: ["Files"],
      },
    });

    await waitFor(() => expect(cancelAttachmentImport).toHaveBeenCalledOnce());
    expect(await screen.findByText("Attachments could not be rolled back safely.")).toHaveAttribute("role", "alert");
    expect(screen.getByRole("button", {
      name: "Attach follow-up images",
    })).toBeEnabled();
    expect(screen.queryByText(imported.name)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {
      name: `Preview attachment ${imported.name}`,
    })).not.toBeInTheDocument();
  });

  it("removes only the submitted draft after a successful navigated-away send", async () => {
    const first = conversation("55555555-5555-4555-8555-555555555555");
    const second = conversation("66666666-6666-4666-8666-666666666666");
    const sent = deferred<void>();
    const view = render(<Composer {...composerProps(first, {
      onSend: () => sent.promise,
    })} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Send this once" },
    });
    await waitFor(() => expect(window.localStorage.getItem(
      `inertia:draft:${first.id}`,
    )).toBe("Send this once"));
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    view.rerender(<Composer {...composerProps(second, {
      onSend: () => sent.promise,
    })} />);
    await act(async () => sent.resolve());
    view.rerender(<Composer {...composerProps(first)} />);

    await waitFor(() => expect(
      screen.getByRole("textbox", { name: "Message" }),
    ).toHaveValue(""));
  });

  it("does not erase a newer persisted draft when an older send settles", async () => {
    const first = conversation("77777777-7777-4777-8777-777777777777");
    const second = conversation("88888888-8888-4888-8888-888888888888");
    const sent = deferred<void>();
    const view = render(<Composer {...composerProps(first, {
      onSend: () => sent.promise,
    })} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Older submitted draft" },
    });
    await waitFor(() => expect(window.localStorage.getItem(
      `inertia:draft:${first.id}`,
    )).toBe("Older submitted draft"));
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    view.rerender(<Composer {...composerProps(second, {
      onSend: () => sent.promise,
    })} />);
    window.localStorage.setItem(
      `inertia:draft:${first.id}`,
      "Newer local draft",
    );
    await act(async () => sent.resolve());
    view.rerender(<Composer {...composerProps(first)} />);

    await waitFor(() => expect(
      screen.getByRole("textbox", { name: "Message" }),
    ).toHaveValue("Newer local draft"));
  });

  it("does not clear a newer draft after returning to the submitted chat", async () => {
    const first = conversation("99999999-9999-4999-8999-999999999999");
    const second = conversation("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const sent = deferred<void>();
    const chooseAttachments = vi.fn()
      .mockResolvedValueOnce(attachmentLease([attachment("submitted")]))
      .mockResolvedValueOnce(attachmentLease([attachment("newer")]));
    const release = vi.fn(async () => undefined);
    const overrides = {
      onSend: () => sent.promise,
      onChooseAttachments: chooseAttachments,
      onReleaseAttachment: release,
    };
    const view = render(<Composer {...composerProps(first, overrides)} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("submitted.png");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Submitted draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    view.rerender(<Composer {...composerProps(second, overrides)} />);
    view.rerender(<Composer {...composerProps(first, overrides)} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Submitted draft" },
    });
    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("newer.png");
    await act(async () => sent.resolve());

    expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Submitted draft");
    expect(screen.getByText("newer.png")).toBeTruthy();
    expect(release).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`))
      .toBe("Submitted draft");
  });

  it("does not restore stale state when a failed send returns to its chat", async () => {
    const first = conversation("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    const second = conversation("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    const sent = deferred<void>();
    const chooseAttachments = vi.fn()
      .mockResolvedValueOnce(attachmentLease([attachment("failed")]))
      .mockResolvedValueOnce(attachmentLease([attachment("newer")]));
    const release = vi.fn(async () => undefined);
    const overrides = {
      onSend: () => sent.promise,
      onChooseAttachments: chooseAttachments,
      onReleaseAttachment: release,
    };
    const view = render(<Composer {...composerProps(first, overrides)} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("failed.png");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Failed submitted draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    view.rerender(<Composer {...composerProps(second, overrides)} />);
    view.rerender(<Composer {...composerProps(first, overrides)} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Newer retry draft" },
    });
    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("newer.png");
    await act(async () => sent.reject(new Error("send failed")));

    expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Newer retry draft");
    expect(screen.getByText("newer.png")).toBeTruthy();
    expect(screen.queryByText("failed.png")).toBeNull();
    await waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(
      "failed",
    ));
    await waitFor(() => expect(
      window.localStorage.getItem(`inertia:draft:${first.id}`),
    ).toBe("Newer retry draft"));
    fireEvent.click(screen.getByRole("button", {
      name: "Remove attachment newer.png",
    }));
    expect(screen.queryByText("newer.png")).toBeNull();
    expect(screen.queryByText("failed.png")).toBeNull();
    await waitFor(() => expect(release).toHaveBeenCalledWith("newer"));
  });

  it("restores an unchanged failed submission after navigating away and back", async () => {
    const first = conversation("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    const second = conversation("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
    const sent = deferred<void>();
    const release = vi.fn(async () => undefined);
    const overrides = {
      onSend: () => sent.promise,
      onChooseAttachments: async () => attachmentLease([attachment("retry")]),
      onReleaseAttachment: release,
    };
    const view = render(<Composer {...composerProps(first, overrides)} />);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("retry.png");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Retry this submission" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(window.localStorage.getItem(`inertia:draft:${first.id}`))
      .toBe("Retry this submission");

    view.rerender(<Composer {...composerProps(second, overrides)} />);
    view.rerender(<Composer {...composerProps(first, overrides)} />);
    await act(async () => sent.reject(new Error("send failed")));

    expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Retry this submission");
    expect(screen.getByText("retry.png")).toBeTruthy();
    expect(release).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", {
      name: "Remove attachment retry.png",
    }));
    await waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(
      "retry",
    ));
  });

  it("does not clear context added after an older submission", async () => {
    const first = conversation("ffffffff-ffff-4fff-8fff-ffffffffffff");
    const second = conversation("12121212-1212-4212-8212-121212121212");
    const sent = deferred<void>();
    const clearPromptContext = vi.fn();
    const overrides = {
      onSend: () => sent.promise,
      onClearPromptContext: clearPromptContext,
    };
    const view = render(<Composer {...composerProps(first, overrides)} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "Inspect this" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    view.rerender(<Composer {...composerProps(second, overrides)} />);
    view.rerender(<Composer {...composerProps(first, {
      ...overrides,
      promptContext: "Diff selection for src/index.ts",
    })} />);
    await act(async () => sent.resolve());

    expect(screen.getByLabelText("Selected diff context")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" }))
      .toHaveValue("Inspect this");
    expect(clearPromptContext).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"] as const)(
    "keeps the newest Stop claim pending after an older %s settlement",
    async (settlement) => {
      const first = conversation("34343434-3434-4434-8434-343434343434");
      const second = conversation("56565656-5656-4656-8656-565656565656");
      const firstStop = deferred<void>();
      const secondStop = deferred<void>();
      const onStop = vi.fn()
        .mockImplementationOnce(() => firstStop.promise)
        .mockImplementationOnce(() => secondStop.promise);
      const overrides = { running: true, onStop };
      const view = render(<Composer {...composerProps(first, overrides)} />);

      fireEvent.click(screen.getByRole("button", { name: "Stop agent" }));
      expect(screen.getByRole("button", { name: "Stopping agent" }))
        .toHaveAttribute("aria-busy", "true");
      view.rerender(<Composer {...composerProps(second, overrides)} />);
      view.rerender(<Composer {...composerProps(first, overrides)} />);
      fireEvent.click(screen.getByRole("button", { name: "Stop agent" }));
      expect(onStop).toHaveBeenCalledTimes(2);

      await act(async () => {
        if (settlement === "success") firstStop.resolve();
        else firstStop.reject(new Error("first stop failed"));
      });

      expect(screen.getByRole("button", { name: "Stopping agent" }))
        .toHaveAttribute("aria-busy", "true");
      await act(async () => secondStop.reject(new Error("second stop failed")));
      expect(screen.getByRole("button", { name: "Stop agent" })).toBeTruthy();
    },
  );

  it("applies a reusable preset without sending or consuming the scratch stash", async () => {
    const current = conversation("67676767-6767-4767-8767-676767676767");
    const onSend = vi.fn(() => Promise.resolve());
    const preset = promptPreset("77777777-7777-4777-8777-777777777777");
    render(<Composer {...composerProps(current, {
      promptPresets: [preset],
      onSend,
      onChooseAttachments: async () => attachmentLease([attachment("kept")]),
    })} />);
    const input = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(input, { target: { value: "Temporary unfinished draft" } });
    openComposerTools();
    fireEvent.click(screen.getByRole("button", { name: "Scratch prompts" }));
    fireEvent.click(screen.getByRole("menuitem", {
      name: /Save current prompt/u,
    }));
    expect(input).toHaveValue("");
    expect(readPromptStash(window.localStorage, current.id)).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", {
      name: "Attach images, documents, or spreadsheets",
    }));
    await screen.findByText("kept.png");
    fireEvent.click(screen.getByRole("button", {
      name: "Prompt presets, 1 saved",
    }));
    fireEvent.click(await screen.findByRole("button", { name: /^Lifecycle review/u }));
    await waitFor(() => expect(input).toHaveValue(preset.body));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText("kept.png")).toBeVisible();
    expect(readPromptStash(window.localStorage, current.id)[0]?.content)
      .toBe("Temporary unfinished draft");
  });

  it("keeps preset insertion owned by the selected split composer", async () => {
    const primary = conversation("78787878-7878-4787-8787-787878787878");
    const secondary = conversation("89898989-8989-4898-8898-898989898989");
    const preset = promptPreset("99999999-9999-4999-8999-999999999999");
    const primarySend = vi.fn(() => Promise.resolve());
    const secondarySend = vi.fn(() => Promise.resolve());
    render(
      <>
        <section aria-label="Primary pane">
          <Composer {...composerProps(primary, {
            promptPresets: [preset],
            onSend: primarySend,
          })} />
        </section>
        <section aria-label="Secondary pane">
          <Composer {...composerProps(secondary, {
            promptPresets: [preset],
            onSend: secondarySend,
          })} />
        </section>
      </>,
    );
    const primaryPane = screen.getByRole("region", { name: "Primary pane" });
    const secondaryPane = screen.getByRole("region", { name: "Secondary pane" });
    const primaryInput = within(primaryPane).getByRole("textbox", {
      name: "Message",
    });
    const secondaryInput = within(secondaryPane).getByRole("textbox", {
      name: "Message",
    });
    fireEvent.change(primaryInput, { target: { value: "Primary draft" } });
    fireEvent.change(secondaryInput, { target: { value: "Secondary draft" } });
    openComposerTools(secondaryPane);

    fireEvent.click(within(secondaryPane).getByRole("button", {
      name: "Prompt presets, 1 saved",
    }));
    const dialog = await within(secondaryPane).findByRole("dialog", {
      name: "Prompt presets",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Lifecycle review/u }));

    expect(primaryInput).toHaveValue("Primary draft");
    await waitFor(() => expect(secondaryInput).toHaveValue(
      `Secondary draft\n\n${preset.body}`,
    ));
    expect(primarySend).not.toHaveBeenCalled();
    expect(secondarySend).not.toHaveBeenCalled();
  });
});
