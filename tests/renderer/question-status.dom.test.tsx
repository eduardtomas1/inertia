import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { InputRequestRow } from "../../src/renderer/src/components/agent-request/InputRequestRow";
import { questionStatusEligible, questionStatusRequests } from "../../src/renderer/src/utils/response-timeline/questionStatus";
import { QuestionStatus } from "../../src/renderer/src/components/status-surface/QuestionStatus";
import { StatusItem } from "../../src/renderer/src/components/status-surface/StatusSurface";
import { questionDigitTarget } from "../../src/renderer/src/components/status-surface/useQuestionStatus";
import { MAX_AGENT_INPUT_ANSWER_CHARS } from "../../src/shared/agent-input-limits";
import type { AgentInputQuestion, AgentInputRequest } from "../../src/shared/contracts";
import { deferred } from "./composer-fixtures";
import {
  ChatHarness,
  queryStatusItem,
  renderAnswerable,
  statusAnnouncement,
  statusItem,
  statusPanel,
  statusPanelBody,
  statusPanelFooter,
} from "./support/status-surface";

type Respond = (request: AgentInputRequest, answers: Record<string, string[]>) => Promise<void>;

function scopeQuestion(overrides: Partial<AgentInputQuestion> = {}): AgentInputQuestion {
  return {
    id: "scope",
    header: "Scope",
    question: "Which scope should the change cover?",
    isOther: false,
    isSecret: false,
    allowMultiple: false,
    options: [
      { id: "wide", label: "Whole renderer", description: "Every chat surface" },
      { id: "narrow", label: "Composer only", description: "Just the dock" },
    ],
    ...overrides,
  };
}

function inputRequest(questions: AgentInputQuestion[], overrides: Partial<AgentInputRequest> = {}): AgentInputRequest {
  return {
    id: "question-request",
    providerId: "codex",
    conversationId: "31313131-3131-4131-8131-313131313131",
    runId: "run-1",
    turnId: "turn-1",
    questions,
    autoResolutionMs: null,
    ...overrides,
  };
}

function renderQuestion(request: AgentInputRequest, onRespond: Respond = vi.fn<Respond>(async () => undefined), pointer = false) {
  renderAnswerable(
    <ChatHarness>
      {pointer && <InputRequestRow request={request} />}
      <QuestionStatus request={request} onRespond={onRespond} />
    </ChatHarness>,
  );
  const textarea = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  const radios = () => within(statusPanel()).getAllByRole("radio");
  const submit = (name = "Submit") => within(statusPanel()).getByRole("button", { name });
  const answer = () => within(statusPanel()).getByRole<HTMLTextAreaElement>("textbox", { name: "Your answer" });
  const toggle = () => statusItem().querySelector<HTMLButtonElement>(".status-toggle")!;
  return { textarea, radios, submit, answer, toggle, onRespond };
}

describe("question status", () => {
  it("opens above the composer with numbered options, nothing chosen in advance, and a Submit that waits for an answer", () => {
    const { radios, submit } = renderQuestion(inputRequest([scopeQuestion()]));
    const item = statusItem();
    expect(item).toHaveAttribute("data-status-kind", "question");
    expect(item).toHaveAttribute("data-status-tone", "input");
    expect(item).toHaveAttribute("data-status-form", "panel");
    expect(item).toHaveAttribute("data-agent-request-state", "question");
    expect(item).toHaveAttribute("data-agent-request-id", "question-request");
    expect(item).toHaveAccessibleName("Question waiting");
    expect(statusAnnouncement()).toBe("Codex needs your input: Which scope should the change cover?");
    const group = within(statusPanel()).getByRole("radiogroup", { name: "Which scope should the change cover?" });
    const [wide, narrow] = within(group).getAllByRole("radio");
    expect(wide).toHaveAccessibleName(/^Whole renderer/u);
    expect(wide).toHaveAccessibleDescription("Every chat surface");
    expect(wide).toHaveAttribute("aria-keyshortcuts", "1");
    expect(narrow).toHaveAttribute("aria-keyshortcuts", "2");
    expect(wide).toHaveAttribute("tabindex", "0");
    expect(narrow).toHaveAttribute("tabindex", "-1");
    expect([...group.querySelectorAll("kbd.kbd-chip")].map((key) => [key.textContent, key.getAttribute("aria-hidden")]))
      .toEqual([["1", "true"], ["2", "true"]]);
    expect(radios().map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(submit()).toHaveAttribute("aria-disabled", "true");
    expect(within(statusPanel()).queryByRole("textbox")).toBeNull();
    expect(item).not.toContainElement(document.activeElement as HTMLElement);
  });

  it("leaves digits to the composer and to its own answer field, and chooses with them from the options", async () => {
    const request = inputRequest([scopeQuestion({ isOther: true })]);
    const { radios, submit, textarea, answer, onRespond } = renderQuestion(request);

    textarea().focus();
    expect(fireEvent.keyDown(textarea(), { key: "2" })).toBe(true);
    answer().focus();
    expect(fireEvent.keyDown(answer(), { key: "2" })).toBe(true);
    expect(answer()).toHaveFocus();
    expect(radios()[1]).toHaveAttribute("aria-checked", "false");

    radios()[0]!.focus();
    expect(fireEvent.keyDown(radios()[0]!, { key: "2" })).toBe(false);
    expect(radios()[1]).toHaveAttribute("aria-checked", "true");
    expect(radios()[1]).toHaveAttribute("tabindex", "0");
    expect(radios()[1]).toHaveFocus();
    expect(fireEvent.keyDown(radios()[1]!, { key: "9" })).toBe(true);
    expect(fireEvent.keyDown(radios()[1]!, { key: "1", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(radios()[1]!, { key: "1", repeat: true })).toBe(false);
    expect(radios()[1]).toHaveAttribute("aria-checked", "true");

    expect(submit()).toHaveAttribute("aria-disabled", "false");
    await userEvent.click(submit());
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["narrow"] });
  });

  it("takes a typed answer in its own field, apart from the composer draft, and sends it with Enter", async () => {
    const request = inputRequest([scopeQuestion({ isOther: true })]);
    const { radios, textarea, answer, onRespond } = renderQuestion(request);
    fireEvent.change(textarea(), { target: { value: "My unsent draft" } });

    expect(answer()).toHaveAttribute("placeholder", "Or type an answer");
    await userEvent.click(radios()[0]!);
    expect(radios()[0]).toHaveAttribute("aria-checked", "true");
    await userEvent.type(answer(), "Only the docs");
    expect(radios()[0]).toHaveAttribute("aria-checked", "false");

    await userEvent.type(answer(), "{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["Only the docs"] });
    expect(textarea()).toHaveValue("My unsent draft");
  });

  it("keeps Shift+Enter as a new line in the answer and stops at the longest answer the runtime takes", async () => {
    const request = inputRequest([scopeQuestion({ options: [] })]);
    const { answer, onRespond } = renderQuestion(request);
    expect(answer()).toHaveAttribute("maxlength", String(MAX_AGENT_INPUT_ANSWER_CHARS));
    await userEvent.type(answer(), "First line{Shift>}{Enter}{/Shift}Second line");
    expect(answer()).toHaveValue("First line\nSecond line");
    expect(onRespond).not.toHaveBeenCalled();
    fireEvent.keyDown(answer(), { key: "Enter", isComposing: true });
    expect(onRespond).not.toHaveBeenCalled();
    await userEvent.type(answer(), "{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["First line\nSecond line"] });
  });

  it("shows what the question is about above it, and the question itself in the closed pill", async () => {
    const { toggle } = renderQuestion(inputRequest([scopeQuestion()]));
    expect(within(statusPanel()).getByText("Scope")).toBeVisible();
    await userEvent.click(toggle());
    expect(toggle()).toHaveTextContent("Which scope should the change cover?");
  });

  it("chooses with Enter and submits with Enter on an option that is already chosen", async () => {
    const single = inputRequest([scopeQuestion()]);
    const { radios, onRespond } = renderQuestion(single);
    radios()[1]!.focus();
    await userEvent.keyboard("{Enter}");
    expect(radios()[1]).toHaveAttribute("aria-checked", "true");
    expect(onRespond).not.toHaveBeenCalled();
    fireEvent.keyDown(radios()[1]!, { key: "Enter", repeat: true });
    expect(onRespond).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(single, { scope: ["narrow"] });
  });

  it("submits several choices with Enter from any option, and chooses with Enter only while there are none", async () => {
    const several = inputRequest([scopeQuestion({ allowMultiple: true })]);
    const { onRespond } = renderQuestion(several);
    const boxes = () => within(statusPanel()).getAllByRole("checkbox");
    boxes()[0]!.focus();
    await userEvent.keyboard("{Enter}");
    expect(boxes()[0]).toHaveAttribute("aria-checked", "true");
    expect(onRespond).not.toHaveBeenCalled();
    boxes()[1]!.focus();
    await userEvent.keyboard("{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(several, { scope: ["wide"] });
  });

  it("answers one question for a double-click, never the next one under the pointer", async () => {
    const options = [{ id: "yes", label: "Yes", description: "" }, { id: "no", label: "No", description: "" }];
    renderQuestion(inputRequest([
      scopeQuestion({ id: "tests", question: "Run the tests?", options }),
      scopeQuestion({ id: "push", question: "Push afterwards?", options }),
    ]));
    fireEvent.click(within(statusPanel()).getAllByRole("radio")[0]!, { detail: 1 });
    fireEvent.click(within(statusPanel()).getAllByRole("radio")[0]!, { detail: 2 });
    expect(within(statusPanel()).getByText("Push afterwards?")).toBeVisible();
    expect(within(statusPanel()).getAllByRole("radio").map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    fireEvent.click(within(statusPanel()).getAllByRole("radio")[0]!, { detail: 1 });
    expect(within(statusPanel()).getAllByRole("radio")[0]).toHaveAttribute("aria-checked", "true");
  });

  it("answers an open question from the answer field alone and focuses it when the person opens the panel", async () => {
    const request = inputRequest([scopeQuestion({ options: [] })]);
    const { submit, answer, toggle, onRespond } = renderQuestion(request);

    expect(within(statusPanel()).queryByRole("radiogroup")).toBeNull();
    expect(answer()).toHaveAttribute("placeholder", "Type your answer");
    expect(submit()).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(toggle());
    await userEvent.click(toggle());
    expect(answer()).toHaveFocus();
    await userEvent.type(answer(), "The composer");
    expect(submit()).toHaveAttribute("aria-disabled", "false");
    await userEvent.type(answer(), "{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["The composer"] });
  });

  it("steps through several questions with Next, advancing after a single choice and keeping answers when paging back", async () => {
    const request = inputRequest([
      scopeQuestion(),
      scopeQuestion({ id: "notes", header: "Notes", question: "Anything else?", options: [] }),
    ]);
    const { submit, answer, onRespond } = renderQuestion(request);
    const pager = () => within(statusPanel()).getByRole("group", { name: "Question navigation" });

    expect(pager()).toHaveTextContent("Question 1 of 2");
    expect(within(pager()).getByText("1/2")).toHaveAttribute("aria-hidden", "true");
    expect(submit("Next")).toHaveAttribute("aria-disabled", "true");
    expect(within(pager()).getByRole("button", { name: "Next question" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(statusPanel()).getByRole("radio", { name: /^Whole renderer/u }));
    expect(pager()).toHaveTextContent("Question 2 of 2");
    expect(statusItem()).toHaveAccessibleName("Question waiting");
    expect(within(statusPanel()).getByText("Anything else?")).toBeVisible();
    expect(answer()).toHaveFocus();

    await userEvent.type(answer(), "Keep it calm");
    await userEvent.click(within(pager()).getByRole("button", { name: "Previous question" }));
    expect(pager()).toHaveTextContent("Question 1 of 2");
    expect(within(statusPanel()).getByRole("radio", { name: /^Whole renderer/u })).toHaveAttribute("aria-checked", "true");
    expect(submit("Next")).toHaveAttribute("aria-disabled", "false");
    await userEvent.click(submit("Next"));
    expect(answer()).toHaveValue("Keep it calm");

    await userEvent.click(submit());
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["wide"], notes: ["Keep it calm"] });
  });

  it("keeps keyboard focus on the next question's options after a single choice advances", async () => {
    const request = inputRequest([
      scopeQuestion(),
      scopeQuestion({
        id: "tone",
        header: "Tone",
        question: "Which tone fits?",
        options: [{ id: "calm", label: "Calm", description: "" }, { id: "bold", label: "Bold", description: "" }],
      }),
    ]);
    const { submit, onRespond } = renderQuestion(request);
    await userEvent.click(within(statusPanel()).getByRole("radio", { name: /^Whole renderer/u }));
    expect(within(statusPanel()).getByRole("radio", { name: /^Calm/u })).toHaveFocus();
    await userEvent.keyboard("2");
    expect(within(statusPanel()).getByRole("radio", { name: /^Bold/u })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(submit());
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["wide"], tone: ["bold"] });
  });

  it("moves the focus to the option a number key chooses, from another option or from Submit", () => {
    const { radios, submit } = renderQuestion(inputRequest([scopeQuestion()]));
    radios()[0]!.focus();
    fireEvent.keyDown(radios()[0]!, { key: "2" });
    expect(radios().map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(radios()[1]).toHaveFocus();
    submit().focus();
    fireEvent.keyDown(submit(), { key: "1" });
    expect(radios()[0]).toHaveFocus();
    expect(radios()[0]).toHaveAttribute("aria-checked", "true");
  });

  it("submits with Ctrl or Cmd+Enter from an option once it is answered", async () => {
    const request = inputRequest([scopeQuestion()]);
    const { radios, onRespond } = renderQuestion(request);
    radios()[0]!.focus();
    fireEvent.keyDown(radios()[0]!, { key: "Enter", metaKey: true });
    expect(onRespond).not.toHaveBeenCalled();
    fireEvent.keyDown(radios()[0]!, { key: "1" });
    await act(async () => { fireEvent.keyDown(radios()[0]!, { key: "Enter", ctrlKey: true }); });
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["wide"] });
  });

  it("moves focus through the options with arrows without choosing; Escape folds to the pill, then returns to the composer", () => {
    const { radios, toggle, textarea } = renderQuestion(inputRequest([scopeQuestion()]));
    const [wide, narrow] = radios();

    wide!.focus();
    fireEvent.keyDown(wide!, { key: "ArrowDown" });
    expect(narrow).toHaveFocus();
    expect(narrow).toHaveAttribute("aria-checked", "false");
    fireEvent.keyDown(narrow!, { key: "ArrowDown" });
    expect(wide).toHaveFocus();
    fireEvent.keyDown(wide!, { key: "End" });
    expect(narrow).toHaveFocus();
    fireEvent.keyDown(narrow!, { key: "Escape" });
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    expect(toggle()).toHaveFocus();
    fireEvent.keyDown(toggle(), { key: "Escape" });
    expect(textarea()).toHaveFocus();
  });

  it("folds to a one-line pill that ignores digit keys and opens again on its first option", async () => {
    const { radios, toggle } = renderQuestion(inputRequest([scopeQuestion()]));

    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(statusPanel()).not.toBeVisible();
    expect(toggle()).toHaveTextContent("Question waiting");
    expect(fireEvent.keyDown(toggle(), { key: "1" })).toBe(true);

    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(statusPanel()).toBeVisible();
    expect(radios()[0]).toHaveAttribute("aria-checked", "false");
    expect(radios()[0]).toHaveFocus();
  });

  it("opens and focuses its first option from the transcript's Answer below row", async () => {
    const { radios, toggle } = renderQuestion(inputRequest([scopeQuestion()]), undefined, true);
    const row = screen.getByRole("group", { name: "Input requested" });
    expect(row).toHaveAttribute("data-agent-request-state", "question-row");
    expect(within(row).getByText("Scope")).toBeVisible();
    await userEvent.click(toggle());
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");

    await userEvent.click(within(row).getByRole("button", { name: "Answer below" }));
    expect(statusItem()).toHaveAttribute("data-status-form", "panel");
    expect(radios()[0]).toHaveFocus();
  });

  it("stays busy while the answer is in flight and keeps the typed answer when the provider rejects it", async () => {
    const response = deferred<void>();
    const onRespond = vi.fn<Respond>(() => response.promise);
    const { submit, answer } = renderQuestion(inputRequest([scopeQuestion({ options: [] })]), onRespond);

    await userEvent.type(answer(), "Retry me");
    await userEvent.click(submit());
    expect(statusItem()).toHaveAttribute("aria-busy", "true");
    expect(submit()).toHaveAttribute("aria-disabled", "true");
    expect(answer()).toHaveAttribute("readonly");
    await act(async () => {
      response.reject(new Error("rejected"));
      await response.promise.catch(() => undefined);
    });
    expect(statusItem()).not.toHaveAttribute("aria-busy");
    expect(answer()).toHaveValue("Retry me");
    expect(submit()).toHaveAttribute("aria-disabled", "false");
  });

  it("keeps focus on Submit while the answer is in flight and returns it to the composer once the question is answered", async () => {
    const response = deferred<void>();
    const onRespond = vi.fn<Respond>(() => response.promise);
    const request = inputRequest([scopeQuestion()]);
    function Chat({ pending }: { pending: boolean }): React.JSX.Element {
      return <ChatHarness>{pending && <QuestionStatus request={request} onRespond={onRespond} />}</ChatHarness>;
    }
    const view = renderAnswerable(<Chat pending />);
    const submit = within(statusPanel()).getByRole("button", { name: "Submit" });
    await userEvent.click(within(statusPanel()).getByRole("radio", { name: /^Whole renderer/u }));
    submit.focus();
    await userEvent.keyboard("{Enter}");
    expect(onRespond).toHaveBeenCalledOnce();
    expect(submit).toHaveAttribute("aria-disabled", "true");
    expect(submit).not.toBeDisabled();
    expect(submit).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onRespond).toHaveBeenCalledOnce();

    await act(async () => { response.resolve(); });
    view.rerender(<Chat pending={false} />);
    expect(queryStatusItem()).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  });

  it("lets several options be chosen and cleared, and sends them together with a typed answer", async () => {
    const request = inputRequest([scopeQuestion({
      allowMultiple: true,
      isOther: true,
      options: [
        { id: "wide", label: "Whole renderer", description: "" },
        { id: "narrow", label: "Composer only", description: "" },
        { id: "docs", label: "Docs", description: "" },
      ],
    })]);
    const { submit, answer, onRespond } = renderQuestion(request);
    const group = within(statusPanel()).getByRole("group", { name: "Which scope should the change cover?" });
    const boxes = () => within(group).getAllByRole("checkbox");
    expect(within(statusPanel()).queryByRole("radio")).toBeNull();
    expect(submit()).toHaveAttribute("aria-disabled", "true");

    await userEvent.click(boxes()[0]!);
    await userEvent.click(boxes()[2]!);
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false", "true"]);
    expect(statusItem()).toHaveAccessibleName("Question waiting");
    await userEvent.click(boxes()[0]!);
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "false", "true"]);
    boxes()[2]!.focus();
    await userEvent.keyboard("2");
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "true", "true"]);

    await userEvent.type(answer(), "and the changelog");
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "true", "true"]);
    await userEvent.click(submit());
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["docs", "narrow", "and the changelog"] });
  });

  it("starts the next question on its first option, with nothing chosen, even when both questions use the same option ids", async () => {
    const options = [{ id: "yes", label: "Yes", description: "" }, { id: "no", label: "No", description: "" }];
    const request = inputRequest([
      scopeQuestion({ id: "tests", header: "Tests", question: "Run the tests?", options }),
      scopeQuestion({ id: "push", header: "Push", question: "Push afterwards?", options }),
    ]);
    const { radios, onRespond } = renderQuestion(request);
    const chosen = radios()[1]!;
    chosen.focus();
    await userEvent.keyboard("2");

    expect(within(statusPanel()).getByText("Push afterwards?")).toBeVisible();
    expect(chosen).not.toBeInTheDocument();
    expect(radios().map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(radios()[0]).toHaveFocus();
    expect(onRespond).not.toHaveBeenCalled();
  });

  it("does not page forward past a question that has no answer yet", async () => {
    const request = inputRequest([scopeQuestion(), scopeQuestion({ id: "notes", header: "Notes", question: "Anything else?", options: [] })]);
    renderQuestion(request);
    const next = within(statusPanel()).getByRole("button", { name: "Next question" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(next);
    expect(within(statusPanel()).getByRole("group", { name: "Question navigation" })).toHaveTextContent("Question 1 of 2");
  });

  it("keeps the options in the part that scrolls and the answer field with its button in the footer", () => {
    renderQuestion(inputRequest([scopeQuestion({ isOther: true })], { autoResolutionMs: 60_000 }));
    expect(within(statusPanelBody()).getAllByRole("radio")).toHaveLength(2);
    expect(within(statusPanelBody()).queryByRole("textbox")).toBeNull();
    expect(within(statusPanelFooter()).getByRole("textbox", { name: "Your answer" })).toBeInTheDocument();
    expect(within(statusPanelFooter()).getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(within(statusPanelFooter()).getByText("May resolve automatically if left unanswered")).toBeInTheDocument();
  });

  it("keeps what was chosen and typed while the person looks at another pending item", async () => {
    const request = inputRequest([scopeQuestion({ isOther: true, allowMultiple: true })]);
    renderAnswerable(
      <ChatHarness>
        <QuestionStatus request={request} onRespond={vi.fn<Respond>(async () => undefined)} />
        <StatusItem id="limit" kind="limit" icon={<i />} title="Usage limit reached" />
      </ChatHarness>,
    );
    await userEvent.click(within(statusPanel()).getAllByRole("checkbox")[1]!);
    await userEvent.type(within(statusPanel()).getByRole("textbox", { name: "Your answer" }), "and the docs");
    await userEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
    expect(statusItem()).toHaveAccessibleName("Usage limit reached");
    await userEvent.click(within(statusItem()).getByRole("button", { name: "Next pending item" }));
    expect(within(statusPanel()).getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(within(statusPanel()).getByRole("textbox", { name: "Your answer" })).toHaveValue("and the docs");
  });

  it("says when the provider may answer for the person", () => {
    renderQuestion(inputRequest([scopeQuestion()], { autoResolutionMs: 60_000 }));
    expect(within(statusPanel()).getByText("May resolve automatically if left unanswered")).toBeVisible();
  });

  it("takes one plain question at a time and leaves secret and host-owned requests to the transcript", () => {
    const plain = inputRequest([scopeQuestion()]);
    const later = inputRequest([scopeQuestion()], { id: "later" });
    const secret = inputRequest([scopeQuestion({ isSecret: true })], { id: "secret" });
    expect(questionStatusEligible(plain)).toBe(true);
    expect(questionStatusEligible(secret)).toBe(false);
    expect(questionStatusEligible(inputRequest([]))).toBe(false);
    expect(questionStatusRequests([secret, plain, later])).toEqual([plain]);
    expect(questionStatusRequests([secret])).toEqual([]);
  });

  it("never reads a digit typed into an editable or a popup as a choice", () => {
    const textarea = document.createElement("textarea");
    const input = document.createElement("input");
    const textbox = document.createElement("div");
    textbox.setAttribute("role", "textbox");
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    const menuItem = menu.appendChild(document.createElement("button"));
    const button = document.createElement("button");
    expect(questionDigitTarget(textarea)).toBe(false);
    expect(questionDigitTarget(input)).toBe(false);
    expect(questionDigitTarget(textbox)).toBe(false);
    expect(questionDigitTarget(menuItem)).toBe(false);
    expect(questionDigitTarget(button)).toBe(true);
  });
});
