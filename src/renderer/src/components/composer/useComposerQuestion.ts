import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { AgentInputQuestion, AgentInputRequest } from "@shared/contracts";
import { buildAgentInputAnswers } from "../../utils/agentInput";
import { focusWasLost } from "../../utils/composerFocusRestore";
import {
  enterQuestionCustomAnswer,
  hasQuestionAnswer,
  questionAcceptsCustomAnswer,
  selectedQuestionOptions,
  selectQuestionOption,
  type AgentQuestionAnswers,
} from "../agent-request/useAgentQuestionState";

export interface ComposerQuestion {
  request: AgentInputRequest;
  onRespond: (request: AgentInputRequest, answers: Record<string, string[]>) => Promise<void>;
}

export interface ComposerQuestionAction {
  label: "Submit" | "Next";
  disabled: boolean;
  busy: boolean;
}

interface DrawerState {
  requestId: string;
  answers: AgentQuestionAnswers;
  custom: Readonly<Record<string, string>>;
  index: number;
  collapsed: boolean;
}

export interface ComposerQuestionController {
  request: AgentInputRequest;
  question: AgentInputQuestion;
  index: number;
  answers: AgentQuestionAnswers;
  selected: readonly string[];
  customAnswer: string;
  customActive: boolean;
  collapsed: boolean;
  busy: boolean;
  placeholder: string;
  action: ComposerQuestionAction;
  submit: () => Promise<void>;
  choose: (optionId: string) => void;
  setCustomAnswer: (value: string) => void;
  goTo: (index: number) => void;
  toggleCollapsed: () => void;
  expand: () => void;
}

const EDITABLE = [
  "input",
  "textarea",
  "select",
  "[contenteditable=\"\"]",
  "[contenteditable=\"true\"]",
  "[contenteditable=\"plaintext-only\"]",
  "[role=\"textbox\"]",
].join(", ");
const POPUP = "[role=\"dialog\"], [aria-modal=\"true\"], [role=\"menu\"], [role=\"listbox\"], [role=\"combobox\"]";

export function questionPlaceholder(question: AgentInputQuestion): string {
  if (question.options.length === 0) return "Type your answer";
  return questionAcceptsCustomAnswer(question)
    ? "Type your own answer, or leave blank to use the selected option"
    : "Choose an option above";
}

export function questionDigitTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest(POPUP)) return false;
  return target.closest(EDITABLE) === null;
}

function withCustomAnswers(
  request: AgentInputRequest,
  answers: AgentQuestionAnswers,
  custom: Readonly<Record<string, string>>,
): AgentQuestionAnswers {
  return request.questions.reduce((current, question) => {
    const typed = custom[question.id]?.trim() ?? "";
    return typed && questionAcceptsCustomAnswer(question)
      ? enterQuestionCustomAnswer(current, question, typed)
      : current;
  }, answers);
}

export function useComposerQuestion({
  question: pending,
  textareaRef,
  composerRef,
  disabled,
}: {
  question: ComposerQuestion | null;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  composerRef: React.RefObject<HTMLElement | null>;
  disabled: boolean;
}): ComposerQuestionController | null {
  const request = pending?.request ?? null;
  const [stored, setStored] = useState<DrawerState | null>(null);
  const [busy, setBusy] = useState(false);
  const state: DrawerState | null = request
    ? stored?.requestId === request.id
      ? stored
      : { requestId: request.id, answers: {}, custom: {}, index: 0, collapsed: false }
    : null;
  const lastIndex = Math.max(0, (request?.questions.length ?? 1) - 1);
  const index = Math.min(state?.index ?? 0, lastIndex);
  const question = request?.questions[index] ?? null;
  const customAnswer = question && state ? state.custom[question.id] ?? "" : "";
  const customAllowed = question !== null && questionAcceptsCustomAnswer(question);
  const customActive = customAllowed && customAnswer.trim().length > 0;
  const selected = state && question ? selectedQuestionOptions(state.answers, question) : [];
  const activeComplete = question !== null && (selected.length > 0 || customActive);
  const isLast = index === lastIndex;
  const busyRef = useRef(false);
  const advanceOrigin = useRef<Element | null | undefined>(undefined);

  const update = (next: Partial<DrawerState>): void => {
    if (!state) return;
    setStored({ ...state, ...next });
  };
  const goTo = (next: number): void => {
    if (!state || busyRef.current) return;
    const target = Math.max(0, Math.min(next, lastIndex));
    if (target === index) return;
    update({ index: target });
  };
  const setCustomAnswer = (value: string): void => {
    if (!state || !question || busyRef.current) return;
    update({ custom: { ...state.custom, [question.id]: value } });
  };
  const choose = (optionId: string): void => {
    if (!state || !question || disabled || busyRef.current) return;
    const checked = question.allowMultiple ? !selected.includes(optionId) : true;
    const answers = selectQuestionOption(state.answers, question, optionId, checked);
    if (question.allowMultiple) {
      update({ answers });
      return;
    }
    const custom = customAnswer ? { ...state.custom, [question.id]: "" } : state.custom;
    if (!isLast) advanceOrigin.current = document.activeElement;
    update({ answers, custom, index: isLast ? index : index + 1 });
  };
  const submit = async (): Promise<void> => {
    if (!state || !request || !pending || busyRef.current || disabled || !activeComplete) return;
    if (!isLast) {
      goTo(index + 1);
      return;
    }
    const answers = withCustomAnswers(request, state.answers, state.custom);
    const missing = request.questions.findIndex(({ id }) => !hasQuestionAnswer(answers, id));
    if (missing >= 0) {
      goTo(missing);
      return;
    }
    const origin = document.activeElement;
    busyRef.current = true;
    setBusy(true);
    try {
      await pending.onRespond(request, buildAgentInputAnswers(request, answers));
    } catch {
      return;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    if (focusWasLost(origin)) textareaRef.current?.focus({ preventScroll: true });
  };

  const chooseFromKey = useEffectEvent((event: KeyboardEvent): void => {
    if (!question || state?.collapsed || busyRef.current || disabled) return;
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!/^[1-9]$/u.test(event.key)) return;
    const option = question.options[Number(event.key) - 1];
    if (!option || !questionDigitTarget(event.target)) return;
    event.preventDefault();
    if (!event.repeat) choose(option.id);
  });
  const requestId = request?.id;
  useEffect(() => {
    const origin = advanceOrigin.current;
    if (origin === undefined) return;
    advanceOrigin.current = undefined;
    if (!focusWasLost(origin)) return;
    const option = question?.options.length
      ? composerRef.current?.querySelector<HTMLElement>(".composer-question-options [tabindex=\"0\"]")
      : null;
    (option ?? textareaRef.current)?.focus({ preventScroll: true });
  }, [composerRef, index, question, requestId, textareaRef]);

  const listening = request !== null;
  useEffect(() => {
    const root = composerRef.current;
    if (!listening || !root) return;
    const handler = (event: KeyboardEvent): void => chooseFromKey(event);
    root.addEventListener("keydown", handler);
    return () => root.removeEventListener("keydown", handler);
  }, [composerRef, listening]);

  const action = useMemo<ComposerQuestionAction>(() => ({
    label: isLast ? "Submit" : "Next",
    disabled: disabled || !activeComplete,
    busy,
  }), [activeComplete, busy, disabled, isLast]);

  if (!request || !question || !state || !pending) return null;
  return {
    request,
    question,
    index,
    answers: state.answers,
    selected: customActive && !question.allowMultiple ? [] : selected,
    customAnswer,
    customActive,
    collapsed: state.collapsed,
    busy,
    placeholder: questionPlaceholder(question),
    action,
    submit,
    choose,
    setCustomAnswer,
    goTo,
    toggleCollapsed: () => update({ collapsed: !state.collapsed }),
    expand: () => { if (state.collapsed) update({ collapsed: false }); },
  };
}
