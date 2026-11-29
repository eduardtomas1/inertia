import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentInputRequest } from "../../src/shared/contracts";

import type { ChatWorkspace } from "../../src/renderer/src/components/ChatWorkspace";
import {
  hasDelegatedAgentComposerFocus,
  requestDelegatedAgentComposerFocus,
  retireDelegatedAgentComposerFocus,
  takeDelegatedAgentComposerFocus,
} from "../../src/renderer/src/components/delegated-agents/delegatedAgentFocus";
import { createDelegatedAgentHostStore } from "../../src/renderer/src/components/delegated-agents/delegatedAgentHostStore";

type ChatProps = ComponentProps<typeof ChatWorkspace>;
const chatProps: ChatProps[] = [];

vi.mock("../../src/renderer/src/components/ChatWorkspace", () => ({
  ChatWorkspace: (props: ChatProps) => {
    chatProps.push(props);
    return (
      <section className="chat-workspace" aria-label={`Chat ${props.conversation?.title ?? "none"}`}>
        <textarea aria-label="Message" defaultValue="" />
        <button type="button" onClick={() => void props.onSendMessage("Child follow-up", [])}>Send</button>
        <button type="button" onClick={() => void props.onStop()}>Stop</button>
        <button
          type="button"
          onClick={() => void props.onRespondToApproval(props.approvals[0]!, "approve")}
        >Approve</button>
        <button type="button" onClick={() => void props.onUpdateConversation({ reasoningEffort: "low" })}>Model</button>
        <button type="button" onClick={() => props.onOpenTurnDiff("child-turn", "src/a.ts")}>Diff</button>
        <button type="button" onClick={() => props.onOpenTurnFile("src/a.ts")}>File</button>
      </section>
    );
  },
}));

import { DelegatedAgentPane } from "../../src/renderer/src/components/delegated-agents/DelegatedAgentPane";
import { enqueueRuntimePrompt } from "../../src/renderer/src/components/composer/runtimeQueueClient";
import type { ChatAttachment, TurnRequestContext } from "../../src/shared/contracts";
import { messageQueueResultSchema } from "../../src/shared/queued-messages";
import { approval, childId, parentId, projectId, setupPane } from "./delegated-agent-pane-fixture";

const setup = setupPane;

afterEach(() => {
  chatProps.length = 0;
});

describe("embedded delegated agent pane", () => {
  it("registers the companion detail subscription before loading the child and releases it on close", async () => {
    const { props, requests } = setup();
    const view = render(<DelegatedAgentPane {...props} />);
    await waitFor(() => expect(requests.some(({ type }) => type === "conversation.detail.load")).toBe(true));
    const subscribe = requests.findIndex((command) =>
      command.type === "conversation.detail.subscription"
      && command.payload.owner === "primary-agent"
      && command.payload.conversationId === childId);
    const load = requests.findIndex((command) =>
      command.type === "conversation.detail.load" && command.payload.conversationId === childId);
    expect(load).toBeGreaterThanOrEqual(0);
    expect(subscribe).toBeGreaterThanOrEqual(0);
    expect(subscribe).toBeLessThan(load);
    expect(requests.some((command) =>
      command.type === "conversation.detail.subscription" && command.payload.owner !== "primary-agent")).toBe(false);
    view.unmount();
    expect(requests.at(-1)).toEqual({
      type: "conversation.detail.subscription",
      payload: { owner: "primary-agent", conversationId: null },
    });
  });

  it("uses the companion owner of its own pane", async () => {
    const { props, requests } = setup();
    render(<DelegatedAgentPane {...props} paneOwner="tertiary" />);
    await waitFor(() => expect(requests.some((command) =>
      command.type === "conversation.detail.subscription" && command.payload.owner === "tertiary-agent")).toBe(true));
  });

  it("renders the child's own chat with no parent navigation and targets every write at the child", async () => {
    const { props, sent, actions, openDelegatedAgent } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chat.closest("[data-delegated-agent-pane]")).toHaveAttribute("data-delegated-agent-pane", childId);
    const latest = chatProps.at(-1)!;
    expect(latest.embedded).toBe(true);
    expect(latest.conversation?.id).toBe(childId);
    expect(latest.onOpenSurface).toBeUndefined();
    expect(latest.actions).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(actions.sendMessageToConversation).toHaveBeenCalledExactlyOnceWith(
      childId, "Child follow-up", [], undefined, false,
    ));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(sent).toContainEqual(expect.objectContaining({
      type: "agent.stop",
      payload: expect.objectContaining({ conversationId: childId }),
    })));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await waitFor(() => expect(sent).toContainEqual(expect.objectContaining({
      type: "conversation.update",
      payload: { conversationId: childId, reasoningEffort: "low" },
    })));
    expect(actions.updateConversationById).not.toHaveBeenCalled();
    expect(openDelegatedAgent).not.toHaveBeenCalled();
    expect(sent.some((command) => command.type === "conversation.select")).toBe(false);
    expect(sent.every((command) => {
      const payload = "payload" in command ? command.payload as { conversationId?: string } : {};
      return payload.conversationId === undefined || payload.conversationId === childId;
    })).toBe(true);
  });

  it("answers the child's approval and input in place through its own runner, refreshing only the child", async () => {
    const { props, host, actions, sent, requests } = setup({ pendingApproval: true });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const loads = () => requests.filter((command) => command.type === "conversation.detail.load").length;
    const before = loads();
    const latest = chatProps.at(-1)!;
    await act(async () => {
      await latest.onRespondToApproval(approval, "approve");
    });
    expect(sent).toContainEqual(expect.objectContaining({
      type: "agent.approval.respond",
      payload: { conversationId: childId, requestId: "child-approval", decision: "approve" },
    }));
    const input = { id: "child-input", conversationId: childId } as unknown as Parameters<typeof latest.onRespondToInput>[0];
    await act(async () => {
      await chatProps.at(-1)!.onRespondToInput(input, { answer: ["Yes"] });
    });
    expect(sent).toContainEqual(expect.objectContaining({
      type: "agent.input.respond",
      payload: { conversationId: childId, requestId: "child-input", answers: { answer: ["Yes"] } },
    }));
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    expect(requests.filter((command) => command.type === "conversation.detail.load")
      .every((command) => command.type === "conversation.detail.load" && command.payload.conversationId === childId)).toBe(true);
    expect(actions.respondToApproval).not.toHaveBeenCalled();
    expect(actions.respondToInput).not.toHaveBeenCalled();
    expect(host.shared.setBusyAction).not.toHaveBeenCalled();
  });

  it("shows approvals and questions the child raised before its tab opened", async () => {
    const input = { ...approval, id: "child-input" } as unknown as AgentInputRequest;
    const other = { ...approval, id: "parent-approval", conversationId: "11111111-1111-4111-8111-111111111111" };
    const { props } = setupPane({ pendingApproval: true, pendingInput: true }, {
      pending: { approvals: [approval, other], inputs: [input] },
    });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const latest = chatProps.at(-1)!;
    expect(latest.approvals.map(({ id }) => id)).toEqual(["child-approval"]);
    expect(latest.inputRequests.map(({ id }) => id)).toEqual(["child-input"]);
  });

  it("keeps its busy state to itself so the parent's controls stay enabled", async () => {
    const { props, host, sent } = setup();
    let parentRenders = 0;
    function Parent(): React.JSX.Element {
      parentRenders += 1;
      return <button type="button" disabled={Boolean(host.shared.busyAction)}>Parent branch</button>;
    }
    render(<><Parent /><DelegatedAgentPane {...props} /></>);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const rendersBefore = parentRenders;
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    await waitFor(() => expect(sent.map(({ type }) => type)).toEqual(expect.arrayContaining(["agent.stop", "conversation.update"])));
    expect(host.shared.setBusyAction).not.toHaveBeenCalled();
    expect(parentRenders).toBe(rendersBefore);
    expect(screen.getByRole("button", { name: "Parent branch" })).toBeEnabled();
  });

  it("queues, steers and compacts through the child with its attachments and context, never activating it", async () => {
    const { props, actions } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const latest = chatProps.at(-1)!;
    actions.runQueueCommand.mockImplementation(async (command: { type: string; payload: { conversationId: string; id: string; content: string } }) =>
      messageQueueResultSchema.parse({
        kind: "message.queue",
        conversationId: command.payload.conversationId,
        entries: [],
        receipt: {
          id: command.payload.id, conversationId: command.payload.conversationId, content: command.payload.content,
          attachments: [], state: "waiting", createdAt: "2026-11-29T10:00:00.000Z", error: null, turnId: null, userMessageId: null,
        },
        revision: 1,
      }));
    await act(async () => {
      await enqueueRuntimePrompt(latest.onQueueCommand!, latest.conversation!.id, "Queue the release notes", []);
    });
    expect(actions.runQueueCommand).toHaveBeenCalledExactlyOnceWith({
      type: "message.queue.enqueue",
      payload: { conversationId: childId, id: expect.any(String), content: "Queue the release notes", attachments: [] },
    });

    const attachment: ChatAttachment = { id: "attachment-1", name: "shot.png", path: "/workspace/shot.png", mimeType: "image/png", size: 12 };
    const context = { fileReferences: [{ path: "CHANGELOG.md" }] } as TurnRequestContext;
    await act(async () => {
      await latest.onSendMessage("Steer with this file", [attachment], context);
    });
    expect(actions.sendMessageToConversation).toHaveBeenLastCalledWith(childId, "Steer with this file", [attachment], context, false);

    const compacted = { compacted: true } as never;
    actions.compactAndSendToConversation.mockResolvedValueOnce(compacted);
    let result: unknown;
    await act(async () => {
      result = await latest.onCompactAndSendMessage!("Compact, then send", [attachment], context);
    });
    expect(actions.compactAndSendToConversation).toHaveBeenCalledExactlyOnceWith(childId, "Compact, then send", [attachment], context, false);
    expect(result).toBe(compacted);
  });

  it("streams the child's turn into its own pane without rendering the parent", async () => {
    const { props, host, emit } = setup({ status: "running" }, { ready: {} });
    let parentRenders = 0;
    function Parent(): React.JSX.Element {
      parentRenders += 1;
      return <p>{host.shared.busyAction ?? "Parent idle"}</p>;
    }
    render(<><Parent /><DelegatedAgentPane {...props} /></>);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    await waitFor(() => expect(chatProps.at(-1)!.conversation?.id).toBe(childId));
    const rendersBefore = parentRenders;
    const run = { conversationId: childId, runId: "child-run", turnId: "child-turn" };
    act(() => {
      emit({ type: "agent.started", ...run });
      emit({ type: "agent.text", ...run, text: "Checking the changelog " });
      emit({ type: "agent.text", ...run, text: "links one by one." });
      emit({ type: "agent.text", conversationId: parentId, runId: "parent-run", turnId: "parent-turn", text: "Parent words." });
    });
    await waitFor(() => expect(JSON.stringify(chatProps.at(-1)!.streaming?.getSnapshot())).toContain("Checking the changelog links one by one."));
    expect(JSON.stringify(chatProps.at(-1)!.streaming?.getSnapshot())).not.toContain("Parent words.");
    expect(parentRenders).toBe(rendersBefore);
    expect(host.shared.setBusyAction).not.toHaveBeenCalled();
    expect(host.shared.setActionError).not.toHaveBeenCalled();
  });

  it("hands the child its own lineage, with its task runner and the hosting parent's opener for grandchildren", async () => {
    const { props, openDelegatedAgent } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const latest = chatProps.at(-1)!;
    expect(latest.lineage?.conversations.some(({ id }) => id === childId)).toBe(true);
    expect(latest.lineage?.run).toBe(latest.onDelegationCommand);
    expect(latest.lineage?.run).toBeTypeOf("function");
    latest.lineage!.openAgent("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "panel");
    expect(openDelegatedAgent).toHaveBeenCalledExactlyOnceWith("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "panel");
  });

  it("returns whether a linked chat could be opened", async () => {
    const { props, openDelegatedAgent } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    openDelegatedAgent.mockReturnValueOnce(false);
    expect(chatProps.at(-1)!.onOpenConversation?.("cccccccc-cccc-4ccc-8ccc-cccccccccccc")).toBe(false);
    expect(chatProps.at(-1)!.onOpenConversation?.("cccccccc-cccc-4ccc-8ccc-cccccccccccc")).toBe(true);
  });

  it("drops its own tab when the child turns out to be deleted", async () => {
    const { props, dropDelegatedAgent } = setup({}, { detail: "deleted" });
    render(<DelegatedAgentPane {...props} />);
    await waitFor(() => expect(dropDelegatedAgent).toHaveBeenCalledExactlyOnceWith(childId));
    expect(await screen.findByRole("status")).toHaveTextContent("This chat was deleted.");
  });

  it("previews media from the child with the child's own file opener", async () => {
    const { props, hostTools } = setup();
    const preview = vi.fn();
    render(<DelegatedAgentPane {...props} onPreviewMedia={preview} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const target = { projectId, conversationId: childId, relativePath: "shot.png", kind: "image" } as never;
    chatProps.at(-1)!.onPreviewMedia?.(target);
    expect(preview).toHaveBeenCalledOnce();
    expect(preview.mock.calls[0]![0]).toBe(target);
    preview.mock.calls[0]![1]("shot.png");
    expect(hostTools.openTurnFile).toHaveBeenCalledWith("shot.png", undefined, undefined);
  });

  it("opens the child's diffs and files through the parent's tools for the child conversation", async () => {
    const { props, hostTools } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    fireEvent.click(screen.getByRole("button", { name: "Diff" }));
    expect(hostTools.openTurnDiff).toHaveBeenCalledExactlyOnceWith(
      "child-turn",
      "src/a.ts",
      expect.objectContaining({ conversationId: childId }),
    );
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    expect(hostTools.openTurnFile).toHaveBeenCalledExactlyOnceWith("src/a.ts", undefined, undefined);
  });

  it("opens a child file from its own checkout in the editor instead of the parent's Files tab", async () => {
    const { props, hostTools, actions } = setup({ worktreePath: "/worktrees/child" });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    fireEvent.click(screen.getByRole("button", { name: "File" }));
    expect(hostTools.openTurnFile).not.toHaveBeenCalled();
    expect(actions.openProjectPath).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      projectId,
      conversationId: childId,
      relativePath: "src/a.ts",
    }));
  });

  it("puts the caret in the child's composer when opened from the parent, leaving the parent's draft alone", async () => {
    const parentComposer = document.createElement("textarea");
    parentComposer.setAttribute("aria-label", "Message");
    parentComposer.value = "Parent draft";
    document.body.append(parentComposer);
    parentComposer.focus();
    const { props } = setup();
    requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`);
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const childComposer = chat.querySelector("textarea")!;
    await waitFor(() => expect(childComposer).toHaveFocus());
    expect(parentComposer.value).toBe("Parent draft");
    parentComposer.remove();
  });

  it("follows the host's live state without the parent scene re-rendering", async () => {
    const { props, host } = setup();
    const store = createDelegatedAgentHostStore(host as never);
    render(<DelegatedAgentPane {...props} host={store} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chatProps.at(-1)!.sending).toBe(false);
    store.set({ ...host, shared: { ...host.shared, sendingConversationIds: new Set([childId]) } } as never);
    expect(chatProps.at(-1)!.sending).toBe(false);
    act(() => store.publish());
    expect(chatProps.at(-1)!.sending).toBe(true);
  });

  it("shows an archived child read-only with a way to restore it", async () => {
    const { props, sent } = setup({}, { archived: true });
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const latest = chatProps.at(-1)!;
    expect(latest.readOnlyBar).toBeTruthy();
    expect(latest.conversation?.archivedAt).toBe("2026-11-29T09:00:00.000Z");
    expect(latest.approvals).toEqual([]);
    expect(latest.goal).toBeNull();
    expect(latest.onForkCommand).toBeUndefined();
    expect(latest.onQueueCommand).toBeUndefined();
    expect(latest.lineage).toBeTruthy();
    expect(latest.lineage!.run).toBeUndefined();
    const { unmount } = render(<>{latest.readOnlyBar}</>);
    expect(screen.getByRole("status")).toHaveTextContent("This agent's chat is archived. Its transcript is read-only.");
    fireEvent.click(screen.getByRole("button", { name: "Restore chat" }));
    await waitFor(() => expect(sent).toContainEqual({
      type: "conversation.unarchive",
      payload: { conversationId: childId },
      requestId: expect.any(String),
    }));
    unmount();
  });

  it("keeps a live child writable", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chatProps.at(-1)!.readOnlyBar).toBeUndefined();
  });

  it("routes a descendant opened inside the child to the hosting parent's opener", async () => {
    const { props, openDelegatedAgent } = setup();
    render(<DelegatedAgentPane {...props} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const grandchild = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    act(() => { chatProps.at(-1)!.onOpenConversation?.(grandchild); });
    expect(openDelegatedAgent).toHaveBeenCalledExactlyOnceWith(grandchild, "primary");
  });

  it("refocuses the composer when its already open tab is opened again, leaving no request behind", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const parentComposer = document.createElement("textarea");
    document.body.append(parentComposer);
    parentComposer.focus();
    act(() => requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`));
    await waitFor(() => expect(chat.querySelector("textarea")).toHaveFocus());
    expect(takeDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(false);
    parentComposer.remove();
  });

  it("lets an unanswered focus request lapse after the 30 second backstop and not before", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`);
    now.mockReturnValue(31_000);
    expect(hasDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(true);
    now.mockReturnValue(31_001);
    expect(takeDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(false);
    now.mockRestore();
  });

  it("does not move focus back to the child when the user focuses the parent before the scheduled frame", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const parentComposer = document.createElement("textarea");
    const parentDraft = document.createElement("textarea");
    document.body.append(parentComposer, parentDraft);
    parentComposer.focus();
    act(() => {
      requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`);
      parentDraft.focus();
    });
    for (let frame = 0; frame < 4; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(parentDraft).toHaveFocus();
    expect(chat.querySelector("textarea")).not.toHaveFocus();
    expect(hasDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(false);
    parentComposer.remove();
    parentDraft.remove();
  });

  it("does not move focus to the child after the user focuses another host's panel, but keeps it for its own panel", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    const otherPanel = document.createElement("aside");
    otherPanel.className = "workspace-panel";
    otherPanel.dataset.panelHost = "secondary:other";
    otherPanel.innerHTML = '<button type="button">Other panel control</button>';
    const ownPanel = document.createElement("aside");
    ownPanel.className = "workspace-panel";
    ownPanel.dataset.panelHost = `primary:${parentId}`;
    ownPanel.innerHTML = '<button type="button">Own panel tab</button>';
    document.body.append(otherPanel, ownPanel);
    try {
      act(() => {
        requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`);
        otherPanel.querySelector("button")!.focus();
      });
      expect(otherPanel.querySelector("button")).toHaveFocus();
      for (let frame = 0; frame < 4; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(otherPanel.querySelector("button")).toHaveFocus();
      expect(hasDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(false);

      act(() => {
        ownPanel.querySelector("button")!.focus();
        requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`);
      });
      await waitFor(() => expect(chat.querySelector("textarea")).toHaveFocus());
    } finally {
      otherPanel.remove();
      ownPanel.remove();
    }
  });

  it("does not move focus to the child after the user focuses the same child's pane in another host", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    expect(chat.closest("[data-delegated-agent-pane]")).toHaveAttribute("data-pane-host", `primary:${parentId}`);
    const otherPanel = document.createElement("aside");
    otherPanel.className = "workspace-panel";
    otherPanel.dataset.panelHost = "secondary:ancestor";
    otherPanel.innerHTML = `<div data-delegated-agent-pane="${childId}" data-pane-host="secondary:ancestor"><button type="button">Other copy</button></div>`;
    document.body.append(otherPanel);
    try {
      act(() => {
        requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`);
        otherPanel.querySelector("button")!.focus();
      });
      for (let frame = 0; frame < 4; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(otherPanel.querySelector("button")).toHaveFocus();
      expect(chat.querySelector("textarea")).not.toHaveFocus();
      expect(hasDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(false);
    } finally {
      otherPanel.remove();
    }
  });

  it("leaves focus alone and retires the request while its host view is hidden", async () => {
    const { props, host } = setup();
    const store = createDelegatedAgentHostStore({ ...host, visible: false } as never);
    render(<DelegatedAgentPane {...props} host={store} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    act(() => requestDelegatedAgentComposerFocus(childId, `primary:${parentId}`));
    for (let frame = 0; frame < 4; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(chat.querySelector("textarea")).not.toHaveFocus();
    expect(hasDelegatedAgentComposerFocus(childId, `primary:${parentId}`)).toBe(false);
  });

  it("turns its open tab read-only when the child is archived while it is shown", async () => {
    const { props, host, dropDelegatedAgent } = setupPane({}, { ready: {} });
    const store = createDelegatedAgentHostStore(host as never);
    render(<DelegatedAgentPane {...props} host={store} />);
    await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    await waitFor(() => expect(chatProps.at(-1)!.detailLoading).toBe(false));
    expect(chatProps.at(-1)!.readOnlyBar).toBeUndefined();
    const snapshot = host.shared.connection.snapshot;
    const child = snapshot.conversations.find(({ id }) => id === childId)!;
    const archivedSnapshot = {
      ...snapshot,
      conversations: snapshot.conversations.filter(({ id }) => id !== childId),
      archivedDelegatedChildren: [{
        id: childId, projectId: child.projectId, title: child.title, providerId: child.providerId, modelLabel: null,
        createdAt: child.createdAt, archivedAt: "2026-11-29T10:00:00.000Z",
        delegatedFrom: { parentConversationId: parentId }, latestTurn: null,
      }],
    };
    store.set({ ...host, shared: { ...host.shared, connection: { ...host.shared.connection, snapshot: archivedSnapshot } } } as never);
    act(() => store.publish());
    await waitFor(() => expect(chatProps.at(-1)!.readOnlyBar).toBeTruthy());
    expect(chatProps.at(-1)!.conversation?.archivedAt).toBe("2026-11-29T10:00:00.000Z");
    expect(dropDelegatedAgent).not.toHaveBeenCalled();
  });

  it("retires a focus request when focus moves elsewhere, when another tab activates, or for another host", async () => {
    const host = `primary:${parentId}`;
    const elsewhere = document.createElement("textarea");
    document.body.append(elsewhere);
    requestDelegatedAgentComposerFocus(childId, host);
    await new Promise((resolve) => setTimeout(resolve, 0));
    elsewhere.focus();
    expect(takeDelegatedAgentComposerFocus(childId, host)).toBe(false);
    requestDelegatedAgentComposerFocus(childId, host);
    retireDelegatedAgentComposerFocus(host, "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(takeDelegatedAgentComposerFocus(childId, host)).toBe(false);
    requestDelegatedAgentComposerFocus(childId, host);
    retireDelegatedAgentComposerFocus("secondary:other", null);
    retireDelegatedAgentComposerFocus(host, childId);
    expect(takeDelegatedAgentComposerFocus(childId, "secondary:other")).toBe(false);
    expect(takeDelegatedAgentComposerFocus(childId, host)).toBe(true);
    elsewhere.remove();
  });

  it("does not steal focus when a tab is restored", async () => {
    const { props } = setup();
    render(<DelegatedAgentPane {...props} />);
    const chat = await screen.findByRole("region", { name: "Chat Fix Private Connect pairing" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(chat.querySelector("textarea")).not.toHaveFocus();
  });
});
