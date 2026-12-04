import { join } from "node:path";

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import {
  questionDigitTarget,
  questionPlaceholder,
} from "../../src/renderer/src/components/composer/useComposerQuestion";
import { focusQuestionDrawer, questionDrawerEligible } from "../../src/renderer/src/components/agent-request/questionDrawer";
import type { AgentInputQuestion, AgentInputRequest } from "../../src/shared/contracts";
import { readSourceText } from "../helpers/source-text";
import { composerProps, conversation, deferred } from "./composer-fixtures";

afterEach(() => {
  window.localStorage.clear();
});

const current = conversation("31313131-3131-4131-8131-313131313131");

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
    id: "drawer-request",
    providerId: "codex",
    conversationId: current.id,
    runId: "run-1",
    turnId: "turn-1",
    questions,
    autoResolutionMs: null,
    ...overrides,
  };
}

function renderDrawer(
  request: AgentInputRequest,
  onRespond: (request: AgentInputRequest, answers: Record<string, string[]>) => Promise<void> = vi.fn(async () => undefined),
  overrides: Partial<React.ComponentProps<typeof Composer>> = {},
) {
  const view = render(<Composer {...composerProps(current, { question: { request, onRespond }, ...overrides })} />);
  const composer = screen.getByRole("region", { name: "Message composer" });
  const drawer = () => document.getElementById(`agent-input-request-${request.id}`)!;
  const textarea = () => within(composer).getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  return { view, composer, drawer, textarea, onRespond };
}

describe("composer question drawer", () => {
  it("docks the question above the editor with numbered radio options, a hint and a Submit crown", () => {
    const { composer, drawer, textarea } = renderDrawer(inputRequest([scopeQuestion()]));

    expect(drawer()).toHaveAttribute("data-agent-request-state", "question");
    expect(drawer().closest("[data-composer-banner-dock]")?.parentElement).toBe(composer);
    expect(drawer().closest(".composer-surface")).toBeNull();
    expect(drawer()).toHaveAccessibleName("Scope");
    expect(within(drawer()).getByRole("status")).toHaveTextContent("Codex needs your input: Which scope should the change cover?");
    const group = within(drawer()).getByRole("radiogroup", { name: "Which scope should the change cover?" });
    const [wide, narrow] = within(group).getAllByRole("radio");
    expect(wide).toHaveAccessibleName(/^Whole renderer/u);
    expect(wide).toHaveAccessibleDescription("Every chat surface");
    expect(wide).toHaveAttribute("aria-keyshortcuts", "1");
    expect(narrow).toHaveAttribute("aria-keyshortcuts", "2");
    expect(wide).toHaveAttribute("tabindex", "0");
    expect(narrow).toHaveAttribute("tabindex", "-1");
    expect(within(drawer()).getByText("1–2 to choose")).toBeVisible();
    expect(within(drawer()).getByText("Enter to submit")).toBeVisible();
    expect(textarea()).toHaveAttribute("placeholder", "Choose an option above");
    const submit = within(composer).getByRole("button", { name: "Submit" });
    expect(submit).toBeDisabled();
    expect(submit).toHaveTextContent("Submit");
    expect(composer.querySelector("[data-composer-action-state='answer']")).not.toBeNull();
  });

  it("leaves digits to any focused editable and chooses with them from elsewhere in the composer", async () => {
    const onRespond = vi.fn(async () => undefined);
    const request = inputRequest([scopeQuestion()]);
    const { composer, drawer, textarea } = renderDrawer(request, onRespond);
    const radios = () => within(drawer()).getAllByRole("radio");

    textarea().focus();
    expect(fireEvent.keyDown(textarea(), { key: "2" })).toBe(true);
    expect(radios()[1]).toHaveAttribute("aria-checked", "false");

    radios()[0]!.focus();
    expect(fireEvent.keyDown(radios()[0]!, { key: "2" })).toBe(false);
    expect(radios()[1]).toHaveAttribute("aria-checked", "true");
    expect(radios()[1]).toHaveAttribute("tabindex", "0");
    expect(fireEvent.keyDown(radios()[1]!, { key: "9" })).toBe(true);
    expect(fireEvent.keyDown(radios()[1]!, { key: "1", ctrlKey: true })).toBe(true);
    expect(radios()[1]).toHaveAttribute("aria-checked", "true");

    const submit = within(composer).getByRole("button", { name: "Submit" });
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["narrow"] });
  });

  it("keeps the custom answer apart from the editor draft and sends it with Enter", async () => {
    const onRespond = vi.fn(async () => undefined);
    const request = inputRequest([scopeQuestion({ isOther: true })]);
    const { drawer, textarea } = renderDrawer(request, onRespond);
    const radios = () => within(drawer()).getAllByRole("radio");

    expect(textarea()).toHaveAttribute("placeholder", "Type your own answer, or leave blank to use the selected option");
    await userEvent.click(radios()[0]!);
    expect(radios()[0]).toHaveAttribute("aria-checked", "true");
    await userEvent.type(textarea(), "Only the docs");
    expect(radios()[0]).toHaveAttribute("aria-checked", "false");
    expect(fireEvent.keyDown(textarea(), { key: "2" })).toBe(true);
    expect(radios()[1]).toHaveAttribute("aria-checked", "false");

    await userEvent.type(textarea(), "{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["Only the docs"] });
  });

  it("never touches or sends the unsent draft while a question is answered", async () => {
    const onRespond = vi.fn(async () => undefined);
    const onSend = vi.fn(async () => undefined);
    const request = inputRequest([scopeQuestion()]);
    const view = render(<Composer {...composerProps(current, { onSend })} />);
    const textarea = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    fireEvent.change(textarea(), { target: { value: "My unsent draft" } });
    view.rerender(<Composer {...composerProps(current, { onSend, question: { request, onRespond } })} />);
    const drawer = document.getElementById(`agent-input-request-${request.id}`)!;

    expect(textarea()).toHaveValue("");
    await userEvent.type(textarea(), "{Enter}");
    expect(onRespond).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();

    await userEvent.click(within(drawer).getAllByRole("radio")[1]!);
    expect(textarea()).toHaveValue("");
    await userEvent.type(textarea(), "{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["narrow"] });
    expect(onSend).not.toHaveBeenCalled();

    view.rerender(<Composer {...composerProps(current, { onSend })} />);
    expect(textarea()).toHaveValue("My unsent draft");
  });

  it("keeps the draft after an option pick on a question that takes its own answer", async () => {
    const request = inputRequest([scopeQuestion({ isOther: true })]);
    const view = render(<Composer {...composerProps(current)} />);
    const textarea = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    fireEvent.change(textarea(), { target: { value: "Draft kept aside" } });
    view.rerender(<Composer {...composerProps(current, { question: { request, onRespond: vi.fn(async () => undefined) } })} />);
    await userEvent.type(textarea(), "Typed answer");
    await userEvent.click(within(document.getElementById(`agent-input-request-${request.id}`)!).getAllByRole("radio")[0]!);
    expect(textarea()).toHaveValue("");

    view.rerender(<Composer {...composerProps(current)} />);
    expect(textarea()).toHaveValue("Draft kept aside");
  });

  it("answers an open question from the editor alone", async () => {
    const onRespond = vi.fn(async () => undefined);
    const request = inputRequest([scopeQuestion({ options: [] })]);
    const { composer, drawer, textarea } = renderDrawer(request, onRespond);

    expect(within(drawer()).queryByRole("radiogroup")).toBeNull();
    expect(textarea()).toHaveAttribute("placeholder", "Type your answer");
    expect(within(composer).getByRole("button", { name: "Submit" })).toBeDisabled();
    await userEvent.type(textarea(), "The composer");
    expect(within(composer).getByRole("button", { name: "Submit" })).toBeEnabled();
    await userEvent.type(textarea(), "{Enter}");
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["The composer"] });
  });

  it("steps through several questions with Next, advancing after a single choice and keeping answers when paging back", async () => {
    const onRespond = vi.fn(async () => undefined);
    const request = inputRequest([
      scopeQuestion(),
      scopeQuestion({ id: "notes", header: "Notes", question: "Anything else?", options: [] }),
    ]);
    const { composer, drawer, textarea } = renderDrawer(request, onRespond);
    const count = () => drawer().querySelector<HTMLElement>(".composer-question-count")!;

    expect(count()).toHaveTextContent("Question 1 of 2");
    expect(within(count()).getByText("1/2")).toHaveAttribute("aria-hidden", "true");
    expect(within(composer).getByRole("button", { name: "Next" })).toBeDisabled();
    expect(within(drawer()).getByRole("button", { name: "Next question" })).toBeDisabled();
    await userEvent.click(within(drawer()).getByRole("radio", { name: /^Whole renderer/u }));
    expect(count()).toHaveTextContent("Question 2 of 2");
    expect(within(drawer()).getByText("Anything else?")).toBeVisible();
    expect(textarea()).toHaveAttribute("placeholder", "Type your answer");
    expect(textarea()).toHaveFocus();

    await userEvent.type(textarea(), "Keep the crown");
    await userEvent.click(within(drawer()).getByRole("button", { name: "Previous question" }));
    expect(count()).toHaveTextContent("Question 1 of 2");
    expect(within(drawer()).getByRole("radio", { name: /^Whole renderer/u })).toHaveAttribute("aria-checked", "true");
    expect(within(composer).getByRole("button", { name: "Next" })).toBeEnabled();
    await userEvent.click(within(composer).getByRole("button", { name: "Next" }));
    expect(textarea()).toHaveValue("Keep the crown");

    await userEvent.click(within(composer).getByRole("button", { name: "Submit" }));
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["wide"], notes: ["Keep the crown"] });
  });

  it("keeps keyboard focus on the next question's options after a single choice advances", async () => {
    const onRespond = vi.fn(async () => undefined);
    const request = inputRequest([
      scopeQuestion(),
      scopeQuestion({
        id: "tone",
        header: "Tone",
        question: "Which tone fits?",
        options: [{ id: "calm", label: "Calm", description: "" }, { id: "bold", label: "Bold", description: "" }],
      }),
    ]);
    const { composer, drawer } = renderDrawer(request, onRespond);
    await userEvent.click(within(drawer()).getByRole("radio", { name: /^Whole renderer/u }));
    expect(within(drawer()).getByRole("radio", { name: /^Calm/u })).toHaveFocus();
    await userEvent.keyboard("2");
    expect(within(drawer()).getByRole("radio", { name: /^Bold/u })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(composer).getByRole("button", { name: "Submit" }));
    expect(onRespond).toHaveBeenCalledExactlyOnceWith(request, { scope: ["wide"], tone: ["bold"] });
  });

  it("moves focus through the options with arrows without choosing, and Escape returns to the editor", async () => {
    const { drawer, textarea } = renderDrawer(inputRequest([scopeQuestion()]));
    const [wide, narrow] = within(drawer()).getAllByRole("radio");

    wide!.focus();
    fireEvent.keyDown(wide!, { key: "ArrowDown" });
    expect(narrow).toHaveFocus();
    expect(narrow).toHaveAttribute("aria-checked", "false");
    fireEvent.keyDown(narrow!, { key: "ArrowDown" });
    expect(wide).toHaveFocus();
    fireEvent.keyDown(wide!, { key: "End" });
    expect(narrow).toHaveFocus();
    fireEvent.keyDown(narrow!, { key: "Escape" });
    expect(textarea()).toHaveFocus();
  });

  it("collapses to a one-line peek that ignores digit keys and expands again", async () => {
    const { drawer, textarea } = renderDrawer(inputRequest([scopeQuestion()]));
    const toggle = within(drawer()).getByRole("button", { name: /^Scope/u, expanded: true });
    const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(drawer()).toHaveAttribute("data-collapsed");
    expect(body).not.toBeVisible();
    expect(toggle).toHaveTextContent("Which scope should the change cover?");
    expect(fireEvent.keyDown(toggle, { key: "1" })).toBe(true);
    expect(textarea()).toHaveValue("");

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(body).toBeVisible();
    expect(within(drawer()).getAllByRole("radio")[0]).toHaveAttribute("aria-checked", "false");
  });

  it("expands a collapsed drawer and focuses its first option for Answer below", async () => {
    const { drawer } = renderDrawer(inputRequest([scopeQuestion()]));
    const toggle = within(drawer()).getByRole("button", { name: /^Scope/u, expanded: true });
    await userEvent.click(toggle);
    expect(drawer()).toHaveAttribute("data-collapsed");

    let focused = false;
    act(() => { focused = focusQuestionDrawer("drawer-request"); });
    expect(focused).toBe(true);
    expect(drawer()).not.toHaveAttribute("data-collapsed");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(drawer()).getAllByRole("radio")[0]).toHaveFocus();
    expect(focusQuestionDrawer("missing-request")).toBe(false);
  });

  it("stays busy while the answer is in flight and keeps the editor answer when the provider rejects it", async () => {
    const response = deferred<void>();
    const onRespond = vi.fn(() => response.promise);
    const { composer, drawer, textarea } = renderDrawer(inputRequest([scopeQuestion({ options: [] })]), onRespond);

    await userEvent.type(textarea(), "Retry me");
    await userEvent.click(within(composer).getByRole("button", { name: "Submit" }));
    expect(drawer()).toHaveAttribute("aria-busy", "true");
    expect(within(composer).getByRole("button", { name: "Submit" })).toBeDisabled();
    await act(async () => {
      response.reject(new Error("rejected"));
      await response.promise.catch(() => undefined);
    });
    expect(drawer()).toHaveAttribute("aria-busy", "false");
    expect(textarea()).toHaveValue("Retry me");
    expect(within(composer).getByRole("button", { name: "Submit" })).toBeEnabled();
  });

  it("offers a separate Stop beside Submit while the turn runs", async () => {
    const onStop = vi.fn(async () => undefined);
    const { composer } = renderDrawer(inputRequest([scopeQuestion()]), undefined, { running: true, onStop });

    expect(within(composer).getByRole("button", { name: "Submit" })).toBeVisible();
    await userEvent.click(within(composer).getByRole("button", { name: "Stop agent" }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("leaves secret and host-owned requests to the transcript", () => {
    expect(questionDrawerEligible(inputRequest([scopeQuestion()]))).toBe(true);
    expect(questionDrawerEligible(inputRequest([scopeQuestion({ isSecret: true })]))).toBe(false);
    expect(questionDrawerEligible(inputRequest([]))).toBe(false);
  });

  it("names the placeholder from what the question accepts and never claims digits from an editable", () => {
    expect(questionPlaceholder(scopeQuestion())).toBe("Choose an option above");
    expect(questionPlaceholder(scopeQuestion({ isOther: true }))).toBe("Type your own answer, or leave blank to use the selected option");
    expect(questionPlaceholder(scopeQuestion({ options: [] }))).toBe("Type your answer");
    const textarea = document.createElement("textarea");
    const input = document.createElement("input");
    const textbox = document.createElement("div");
    textbox.setAttribute("role", "textbox");
    const button = document.createElement("button");
    expect(questionDigitTarget(textarea)).toBe(false);
    expect(questionDigitTarget(input)).toBe(false);
    expect(questionDigitTarget(textbox)).toBe(false);
    expect(questionDigitTarget(button)).toBe(true);
  });

  it("styles the drawer from tokens only, without height motion, with reduced-motion and forced-colours paths", () => {
    const css = readSourceText(join(process.cwd(), "src/renderer/src/components/composer/ComposerQuestionDrawer.css"));
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/iu);
    expect(css).not.toMatch(/transition:[^;]*\b(?:height|max-height)\b/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
  });
});
