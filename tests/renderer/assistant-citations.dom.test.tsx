import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  serializeAssistantCitation,
  type AssistantCitation,
} from "../../src/shared/assistant-citations";
import { Composer } from "../../src/renderer/src/components/Composer";
import { ComposerCitationChips } from "../../src/renderer/src/components/citations/ComposerCitationChips";
import { AssistantCitationCard, UserMessageText } from "../../src/renderer/src/components/citations/UserMessageText";
import { AssistantCitationNavigationContext } from "../../src/renderer/src/components/citations/AssistantCitationNavigation";
import { AssistantCitationNotices } from "../../src/renderer/src/components/citations/AssistantCitationNotices";
import { AssistantSelectionToolbar } from "../../src/renderer/src/components/citations/AssistantSelectionToolbar";
import { requestComposerCitation, registerComposerPrefillTarget } from "../../src/renderer/src/utils/composerPrefill";
import {
  dismissAssistantCitationNotice,
  failAssistantCitationFocus,
  pendingAssistantCitationFocus,
  readAssistantCitationNotices,
  requestAssistantCitationFocus,
  showAssistantCitationNotice,
} from "../../src/renderer/src/utils/assistantCitationFocus";
import { ASSISTANT_CITATION_COPY } from "../../src/renderer/src/utils/assistantCitationCopy";
import { composeComposerCitations } from "../../src/renderer/src/utils/composerCitations";
import { composerProps, conversation } from "./composer-fixtures";
import type { MessageQueueResult, QueuedMessage } from "../../src/shared/queued-messages";
import type { QueueCommand, QueueCommandRunner } from "../../src/renderer/src/components/composer/runtimeQueueClient";

function citation(overrides: Partial<AssistantCitation> = {}): AssistantCitation {
  return {
    version: 1,
    conversationId: "chat-cite",
    messageId: "answer-1",
    text: "Cache the parsed config per worktree.",
    start: 16,
    end: 53,
    prefix: "Recommendation: ",
    suffix: " It avoids rereads.",
    ...overrides,
  };
}

afterEach(() => {
  window.localStorage.clear();
  for (const notice of readAssistantCitationNotices()) dismissAssistantCitationNotice(notice.id);
  vi.useRealTimers();
});

describe("citing into the composer", () => {
  it("adds a cited passage as a chip, keeps the textarea for the typed words and sends both", async () => {
    const current = conversation("chat-cite-send");
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, { onSend })} />);
    const textbox = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(textbox, { target: { value: "Why per worktree?" } });

    let received = false;
    act(() => { received = requestComposerCitation({ conversationId: current.id, citation: citation({ conversationId: current.id }), sourceAnchor: null }); });
    expect(received).toBe(true);

    const chip = await screen.findByRole("listitem");
    expect(within(chip).getByRole("button", { name: "View cited assistant text: Cache the parsed config per worktree." })).toBeInTheDocument();
    const comment = await screen.findByRole("textbox", { name: "Comment on selected text" });
    await waitFor(() => expect(comment).toHaveFocus());
    expect(textbox).toHaveValue("Why per worktree?");

    fireEvent.change(comment, { target: { value: "  Is this still true?  " } });
    fireEvent.keyDown(comment, { key: "Enter" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit citation comment" })).not.toBeInTheDocument());
    expect(within(chip).getByRole("button", { name: "Edit citation comment" })).toBeInTheDocument();
    await waitFor(() => expect(window.localStorage.getItem(`inertia:draft:${current.id}`) ?? "").toContain("comment=Is+this+still+true%3F"));

    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    const sent = (onSend.mock.calls[0] as unknown as [string])[0];
    expect(sent).toBe(composeComposerCitations([{ ...citation({ conversationId: current.id }), comment: "Is this still true?" }], "Why per worktree?"));
  });

  it("restores the chip and its comment from a saved draft and keeps it while the text is edited", async () => {
    const current = conversation("chat-cite-draft");
    const saved = { ...citation({ conversationId: current.id }), comment: "Check this" };
    window.localStorage.setItem(`inertia:draft:${current.id}`, composeComposerCitations([saved], "Draft words"));
    render(<Composer {...composerProps(current)} />);
    const textbox = screen.getByRole("textbox", { name: "Message" });
    expect(textbox).toHaveValue("Draft words");
    expect(await screen.findByRole("button", { name: "View cited assistant text: Check this" })).toBeInTheDocument();
    fireEvent.change(textbox, { target: { value: "Edited words" } });
    expect(await screen.findByRole("button", { name: "View cited assistant text: Check this" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove citation" }));
    await waitFor(() => expect(screen.queryByRole("listitem")).not.toBeInTheDocument());
    expect(textbox).toHaveValue("Edited words");
  });

  it("saves the comment and sends with Command or Control plus Enter", async () => {
    const current = conversation("chat-cite-ctrl-enter");
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, { onSend })} />);
    act(() => { requestComposerCitation({ conversationId: current.id, citation: citation({ conversationId: current.id }), sourceAnchor: null }); });
    const comment = await screen.findByRole("textbox", { name: "Comment on selected text" });
    fireEvent.change(comment, { target: { value: "Explain" } });
    fireEvent.keyDown(comment, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    expect((onSend.mock.calls[0] as unknown as [string])[0]).toBe(serializeAssistantCitation({ ...citation({ conversationId: current.id }), comment: "Explain" }));
  });

  it("drops a fresh citation when its comment is cancelled with Escape", async () => {
    const current = conversation("chat-cite-escape");
    render(<Composer {...composerProps(current)} />);
    act(() => { requestComposerCitation({ conversationId: current.id, citation: citation({ conversationId: current.id }), sourceAnchor: null }); });
    const comment = await screen.findByRole("textbox", { name: "Comment on selected text" });
    fireEvent.keyDown(comment, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listitem")).not.toBeInTheDocument());
  });

  it("refuses a citation for another chat or a disabled composer", () => {
    const current = conversation("chat-cite-refuse");
    const { rerender } = render(<Composer {...composerProps(current)} />);
    expect(requestComposerCitation({ conversationId: "other-chat", citation: citation({ conversationId: "other-chat" }), sourceAnchor: null })).toBe(false);
    rerender(<Composer {...composerProps(current, { disabled: true })} />);
    let received = true;
    act(() => { received = requestComposerCitation({ conversationId: current.id, citation: citation({ conversationId: current.id }), sourceAnchor: null }); });
    expect(received).toBe(false);
  });
});

describe("citing inside a queued message edit", () => {
  it("saves a comment with Command or Control plus Enter as a queue edit instead of sending a new turn", async () => {
    const current = conversation("83838383-8383-4383-8383-838383838383");
    const quoted = citation({ conversationId: current.id });
    const item: QueuedMessage = {
      id: "84848484-8484-4484-8484-848484848484",
      conversationId: current.id,
      content: composeComposerCitations([quoted], "Original question"),
      attachments: [],
      state: "waiting",
      createdAt: "2026-11-30T00:00:00.000Z",
      editRevision: 2,
      error: null,
      turnId: null,
      userMessageId: null,
    };
    const edits: QueueCommand[] = [];
    let entries = [item];
    const run = vi.fn<QueueCommandRunner>(async (command): Promise<MessageQueueResult> => {
      if (command.type === "message.queue.edit") {
        edits.push(command);
        const payload = command.payload as { content: string };
        entries = [{ ...item, content: payload.content, editRevision: 3 }];
      }
      return { kind: "message.queue", conversationId: current.id, entries, receipt: null };
    });
    const onSend = vi.fn(async () => undefined);
    render(<Composer {...composerProps(current, { running: false, onQueueCommand: run, onSend })} />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit queued message" }, { timeout: 5_000 }));
    await screen.findByRole("region", { name: "Editing queued message" });
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Original question");
    fireEvent.click(await screen.findByRole("button", { name: "Add comment to citation" }));
    const comment = await screen.findByRole("textbox", { name: "Comment on selected text" });
    expect(comment).toHaveAccessibleDescription(
      "Enter to save the citation comment; Command/Ctrl+Enter to save it and update the queued message; Shift+Enter for a new line.",
    );
    fireEvent.change(comment, { target: { value: "Still valid?" } });
    fireEvent.keyDown(comment, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(edits).toHaveLength(1));
    expect((edits[0]!.payload as { content: string }).content)
      .toBe(composeComposerCitations([{ ...quoted, comment: "Still valid?" }], "Original question"));
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe("citation chips", () => {
  function renderChips(overrides: Partial<React.ComponentProps<typeof ComposerCitationChips>> = {}) {
    const props: React.ComponentProps<typeof ComposerCitationChips> = {
      citations: [citation({ comment: "Keep it" })],
      openComment: null,
      onOpenCommentChange: vi.fn(),
      onSaveComment: vi.fn(() => true),
      onSaveCommentAndSend: vi.fn(() => true),
      onRemove: vi.fn(),
      onRestoreFocus: vi.fn(),
      ...overrides,
    };
    return { props, ...render(<ComposerCitationChips {...props} />) };
  }

  it("labels the chip with the comment and opens the editor from the pencil", () => {
    const { props } = renderChips();
    fireEvent.click(screen.getByRole("button", { name: "Edit citation comment" }));
    expect(props.onOpenCommentChange).toHaveBeenCalledWith({ index: 0, sourceAnchor: null, fresh: false });
    expect(screen.getByRole("button", { name: "View cited assistant text: Keep it" })).toBeInTheDocument();
  });

  it("commits a changed comment when the editor is dismissed by clicking away", () => {
    const { props } = renderChips({ openComment: { index: 0, sourceAnchor: null, fresh: false } });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment on selected text" }), { target: { value: "Rethink" } });
    fireEvent.pointerDown(document.body);
    expect(props.onSaveComment).toHaveBeenCalledWith(0, "Rethink");
    expect(props.onOpenCommentChange).toHaveBeenCalledWith(null);
  });

  it("keeps an over-length comment open, explains the limit and disables Save", () => {
    const { props } = renderChips({ openComment: { index: 0, sourceAnchor: null, fresh: false } });
    fireEvent.change(screen.getByRole("textbox", { name: "Comment on selected text" }), {
      target: { value: "x".repeat(ASSISTANT_CITATION_MAX_COMMENT_LENGTH + 1) },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Comments can contain up to 8,000 characters.");
    expect(screen.getByRole("button", { name: "Shorten comment" })).toBeDisabled();
    fireEvent.pointerDown(document.body);
    expect(props.onSaveComment).not.toHaveBeenCalled();
    expect(props.onOpenCommentChange).not.toHaveBeenCalledWith(null);
  });

  it("keeps the saved comment when Escape cancels an existing citation's editor", () => {
    const { props } = renderChips({ openComment: { index: 0, sourceAnchor: null, fresh: false } });
    const input = screen.getByRole("textbox", { name: "Comment on selected text" });
    fireEvent.change(input, { target: { value: "Discard me" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(props.onSaveComment).not.toHaveBeenCalled();
    expect(props.onRemove).not.toHaveBeenCalled();
    expect(props.onRestoreFocus).toHaveBeenCalled();
  });

  it("keeps Shift+Enter for a new line inside the comment", () => {
    const { props } = renderChips({ openComment: { index: 0, sourceAnchor: null, fresh: false } });
    const input = screen.getByRole("textbox", { name: "Comment on selected text" });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(props.onSaveComment).not.toHaveBeenCalled();
    expect(input).toHaveAccessibleDescription("Enter to save the citation comment; Command/Ctrl+Enter to save and send; Shift+Enter for a new line.");
  });
});

describe("sent citation cards", () => {
  it("shows the quote in its context with the comment and opens the source on click", () => {
    const open = vi.fn();
    const quoted = { ...citation(), comment: "Why?" };
    render(
      <AssistantCitationNavigationContext.Provider value={open}>
        <p><UserMessageText content={composeComposerCitations([quoted], "Please apply it.")} /></p>
      </AssistantCitationNavigationContext.Provider>,
    );
    const card = screen.getByRole("button", { name: "Go to quoted response: Cache the parsed config per worktree." });
    expect(card).toHaveTextContent("…Recommendation: Cache the parsed config per worktree. It avoids rereads.…");
    expect(card.querySelector("mark")).toHaveTextContent("Cache the parsed config per worktree.");
    expect(screen.getByText("Why?")).toBeInTheDocument();
    const prose = screen.getByText("Please apply it.");
    expect(prose.tagName).toBe("SPAN");
    expect(prose.textContent).toBe("Please apply it.");
    expect(screen.queryByText(/inertia-citation/u)).not.toBeInTheDocument();
    fireEvent.click(card);
    expect(open).toHaveBeenCalledWith(quoted);
  });

  it("shows a whole-response quote without context marks", () => {
    render(<AssistantCitationCard citation={citation({ prefix: "", suffix: "" })} />);
    const card = screen.getByRole("button", { name: /Go to quoted response/u });
    expect(card.querySelector("mark")).toBeNull();
    expect(card).toHaveAttribute("aria-disabled", "true");
  });
});

describe("citation navigation notices", () => {
  it("reports an unavailable source and a stale navigation once each", () => {
    vi.useFakeTimers();
    const cited = citation();
    requestAssistantCitationFocus(cited, "origin-chat");
    expect(pendingAssistantCitationFocus(cited.conversationId)).toBe(cited);
    failAssistantCitationFocus(cited.conversationId, cited.messageId, "unavailable");
    expect(pendingAssistantCitationFocus(cited.conversationId)).toBeNull();
    expect(readAssistantCitationNotices()).toEqual([expect.objectContaining({ kind: "unavailable" })]);

    requestAssistantCitationFocus(cited, "origin-chat");
    vi.advanceTimersByTime(10_000);
    expect(readAssistantCitationNotices()).toEqual([expect.objectContaining({ kind: "couldNotOpen" })]);
  });

  it("maps load and role failures to their messages", () => {
    const cited = citation();
    requestAssistantCitationFocus(cited, "origin-chat");
    failAssistantCitationFocus(cited.conversationId, cited.messageId, "load-failed");
    expect(readAssistantCitationNotices().at(-1)).toMatchObject({ kind: "couldNotLoad" });
    requestAssistantCitationFocus(cited, "origin-chat");
    failAssistantCitationFocus(cited.conversationId, cited.messageId, "not-assistant");
    expect(readAssistantCitationNotices().at(-1)).toMatchObject({ kind: "notAssistant" });
  });

  it("shows the notice in the chat's workspace and dismisses it", () => {
    const scroll = { current: null as HTMLDivElement | null };
    render(
      <div className="chat-workspace">
        <div ref={(element) => { scroll.current = element; }} data-assistant-citation-viewport="chat-cite" />
        <AssistantCitationNotices conversationId="chat-cite" scrollElementRef={scroll} />
      </div>,
    );
    act(() => showAssistantCitationNotice(["chat-cite"], "changed"));
    expect(screen.getByRole("status")).toHaveTextContent(ASSISTANT_CITATION_COPY.changed.title);
    expect(screen.getByRole("status")).toHaveTextContent("Showing the source response. The saved quote is unchanged.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss citation notice" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("Cite action on selected assistant text", () => {
  function selectAnswerText(start: number, end: number) {
    const viewport = screen.getByTestId("viewport");
    const text = viewport.querySelector("p")!.firstChild as Text;
    const rect = { left: 40, top: 40, right: 240, bottom: 60, width: 200, height: 20, x: 40, y: 40, toJSON: () => ({}) };
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(rect as DOMRect);
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue(Object.assign([rect], { item: (index: number) => [rect][index] ?? null }) as unknown as DOMRectList);
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue({ ...rect, top: 0, bottom: 600, right: 800, left: 0 } as DOMRect);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  }

  function renderViewport(answer: string) {
    const scroll = { current: null as HTMLDivElement | null };
    return render(
      <div ref={(element) => { scroll.current = element; }} data-testid="viewport" data-assistant-citation-viewport="chat-cite">
        <div data-assistant-citation-source="answer-1" data-assistant-citation-conversation="chat-cite">
          <p>{answer}</p>
        </div>
        <AssistantSelectionToolbar conversationId="chat-cite" scrollElementRef={scroll} />
      </div>,
    );
  }

  it("offers Cite for a selection and hands the quote with its context to the chat's composer", async () => {
    const received = vi.fn(() => true);
    const unregister = registerComposerPrefillTarget({ conversationId: () => "chat-cite", receive: vi.fn(), receiveCitation: received });
    renderViewport("Recommendation: Cache the parsed config per worktree. It avoids rereads.");
    selectAnswerText(16, 53);
    const cite = await screen.findByRole("button", { name: "Cite selection in composer" });
    expect(cite).toHaveTextContent("Cite");
    fireEvent.click(cite);
    expect(received).toHaveBeenCalledWith(
      citation({ prefix: "Recommendation: ", suffix: " It avoids rereads." }),
      expect.objectContaining({ source: expect.any(HTMLElement) }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cite selection in composer" })).not.toBeInTheDocument());
    unregister();
    vi.restoreAllMocks();
  });

  it("disables Cite for a selection longer than a citation can hold", async () => {
    renderViewport("y".repeat(ASSISTANT_CITATION_MAX_TEXT_LENGTH + 10));
    selectAnswerText(0, ASSISTANT_CITATION_MAX_TEXT_LENGTH + 1);
    const cite = await screen.findByRole("button", { name: "Selection is too long to cite" });
    expect(cite).toHaveTextContent("Shorten selection");
    expect(cite).toHaveAttribute("aria-disabled", "true");
    vi.restoreAllMocks();
  });

  it("tells the reader when no composer can take the quote", async () => {
    renderViewport("Recommendation: Cache the parsed config per worktree. It avoids rereads.");
    selectAnswerText(16, 53);
    fireEvent.click(await screen.findByRole("button", { name: "Cite selection in composer" }));
    expect(readAssistantCitationNotices().at(-1)).toMatchObject({ kind: "composerUnavailable" });
    vi.restoreAllMocks();
  });
});
