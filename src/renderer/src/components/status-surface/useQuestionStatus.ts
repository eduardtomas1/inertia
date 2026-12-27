import { useRef, useState } from "react";
import type { AgentInputQuestion, AgentInputRequest } from "@shared/contracts";
import { buildAgentInputAnswers } from "../../utils/agentInput";
import {
  enterQuestionCustomAnswer,
  hasQuestionAnswer,
  questionAcceptsCustomAnswer,
  selectedQuestionOptions,
  selectQuestionOption,
  type AgentQuestionAnswers,
} from "../agent-request/useAgentQuestionState";
import { focusStatusElement, useStatusAnswersWait } from "./StatusSurface";

export type RespondToQuestion = (request: AgentInputRequest, answers: Record<string, string[]>) => Promise<void>;

interface QuestionState {
  requestId: string;
  answers: AgentQuestionAnswers;
  custom: Readonly<Record<string, string>>;
  index: number;
}

export interface QuestionStatusController {
  question: AgentInputQuestion;
  index: number;
  total: number;
  selected: readonly string[];
  customAnswer: string;
  customAllowed: boolean;
  canAdvance: boolean;
  busy: boolean;
  waiting: boolean;
  actionLabel: "Submit" | "Next";
  submit: () => Promise<void>;
  choose: (optionId: string) => void;
  confirm: (optionId: string) => boolean;
  chooseFromKey: (event: React.KeyboardEvent<HTMLElement>) => void;
  setCustomAnswer: (value: string) => void;
  goTo: (index: number) => void;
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

export function useQuestionStatus({
  request,
  onRespond,
}: {
  request: AgentInputRequest;
  onRespond: RespondToQuestion;
}): QuestionStatusController | null {
  const [stored, setStored] = useState<QuestionState | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useStatusAnswersWait();
  const state: QuestionState = stored?.requestId === request.id
    ? stored
    : { requestId: request.id, answers: {}, custom: {}, index: 0 };
  const lastIndex = Math.max(0, request.questions.length - 1);
  const index = Math.min(state.index, lastIndex);
  const question = request.questions[index] ?? null;
  const customAnswer = question ? state.custom[question.id] ?? "" : "";
  const customAllowed = question !== null && questionAcceptsCustomAnswer(question);
  const customActive = customAllowed && customAnswer.trim().length > 0;
  const selected = question ? selectedQuestionOptions(state.answers, question) : [];
  const activeComplete = question !== null && (selected.length > 0 || customActive);
  const isLast = index === lastIndex;
  const busyRef = useRef(false);

  const update = (next: Partial<QuestionState>): void => setStored({ ...state, ...next });
  const goTo = (next: number): void => {
    if (busyRef.current) return;
    const target = Math.max(0, Math.min(next, lastIndex));
    if (target > index && !activeComplete) return;
    if (target !== index) update({ index: target });
  };
  const setCustomAnswer = (value: string): void => {
    if (!question || busyRef.current) return;
    update({ custom: { ...state.custom, [question.id]: value } });
  };
  const choose = (optionId: string): void => {
    if (!question || busyRef.current || waiting) return;
    const checked = question.allowMultiple ? !selected.includes(optionId) : true;
    const answers = selectQuestionOption(state.answers, question, optionId, checked);
    if (question.allowMultiple) {
      update({ answers });
      return;
    }
    const custom = customAnswer ? { ...state.custom, [question.id]: "" } : state.custom;
    update({ answers, custom, index: isLast ? index : index + 1 });
  };
  const submit = async (): Promise<void> => {
    if (busyRef.current || waiting || !activeComplete) return;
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
    busyRef.current = true;
    setBusy(true);
    try {
      await onRespond(request, buildAgentInputAnswers(request, answers));
    } catch {
      return;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const confirm = (optionId: string): boolean => {
    const answered = question?.allowMultiple ? activeComplete : selected.includes(optionId) && !customActive;
    if (!answered) return false;
    void submit();
    return true;
  };
  const chooseFromKey = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (!question || busyRef.current) return;
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!/^[1-9]$/u.test(event.key)) return;
    const option = question.options[Number(event.key) - 1];
    if (!option || !questionDigitTarget(event.target)) return;
    event.preventDefault();
    if (event.repeat || waiting) return;
    focusStatusElement(event.currentTarget.querySelectorAll<HTMLElement>("[data-question-option]")[Number(event.key) - 1]);
    choose(option.id);
  };

  if (!question) return null;
  return {
    question,
    index,
    total: request.questions.length,
    selected: customActive && !question.allowMultiple ? [] : selected,
    customAnswer,
    customAllowed,
    canAdvance: activeComplete,
    busy,
    waiting,
    actionLabel: isLast ? "Submit" : "Next",
    submit,
    choose,
    confirm,
    chooseFromKey,
    setCustomAnswer,
    goTo,
  };
}
