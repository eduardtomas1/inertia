import { useCallback, useState } from "react";
import type { AgentInputQuestion, AgentInputRequest } from "@shared/contracts";

export type AgentQuestionAnswers = Readonly<Record<string, readonly string[]>>;

export function hasQuestionAnswer(answers: AgentQuestionAnswers, questionId: string): boolean {
  return (answers[questionId] ?? []).some((value) => Boolean(value.trim()));
}

export function questionAcceptsCustomAnswer(question: AgentInputQuestion): boolean {
  return question.options.length === 0 || question.isOther;
}

export function selectQuestionOption(
  answers: AgentQuestionAnswers,
  question: AgentInputQuestion,
  optionId: string,
  checked: boolean,
): AgentQuestionAnswers {
  const optionIds = new Set(question.options.map(({ id }) => id));
  const values = answers[question.id] ?? [];
  const custom = values.filter((value) => !optionIds.has(value));
  if (!question.allowMultiple) return { ...answers, [question.id]: checked ? [optionId] : custom };
  const selectedIds = values.filter((value) => optionIds.has(value) && value !== optionId);
  return {
    ...answers,
    [question.id]: checked ? [...selectedIds, optionId, ...custom] : [...selectedIds, ...custom],
  };
}

export function enterQuestionCustomAnswer(
  answers: AgentQuestionAnswers,
  question: AgentInputQuestion,
  value: string,
): AgentQuestionAnswers {
  const optionIds = new Set(question.options.map(({ id }) => id));
  const selectedIds = (answers[question.id] ?? []).filter((answer) => optionIds.has(answer));
  return {
    ...answers,
    [question.id]: [
      ...(question.allowMultiple ? selectedIds : []),
      ...(value ? [value] : []),
    ],
  };
}

export function selectedQuestionOptions(answers: AgentQuestionAnswers, question: AgentInputQuestion): string[] {
  const optionIds = new Set(question.options.map(({ id }) => id));
  return (answers[question.id] ?? []).filter((value) => optionIds.has(value));
}

export function questionCustomAnswer(answers: AgentQuestionAnswers, question: AgentInputQuestion): string {
  const optionIds = new Set(question.options.map(({ id }) => id));
  return (answers[question.id] ?? []).find((value) => !optionIds.has(value)) ?? "";
}

export interface AgentQuestionState {
  answers: AgentQuestionAnswers;
  activeIndex: number;
  activeQuestion: AgentInputQuestion | null;
  isLast: boolean;
  complete: boolean;
  hasAnswer: (questionId: string) => boolean;
  setActiveIndex: (index: number) => void;
  selectOption: (question: AgentInputQuestion, optionId: string, checked: boolean) => void;
  enterCustomAnswer: (question: AgentInputQuestion, value: string) => void;
  replaceAnswers: (answers: AgentQuestionAnswers) => void;
}

export function useAgentQuestionState(request: AgentInputRequest): AgentQuestionState {
  const [answers, setAnswers] = useState<AgentQuestionAnswers>({});
  const [activeIndex, setActiveIndexState] = useState(0);
  const lastIndex = Math.max(0, request.questions.length - 1);
  const index = Math.min(activeIndex, lastIndex);
  const setActiveIndex = useCallback((next: number) => {
    setActiveIndexState(Math.max(0, Math.min(next, lastIndex)));
  }, [lastIndex]);
  const selectOption = useCallback((question: AgentInputQuestion, optionId: string, checked: boolean) => {
    setAnswers((current) => selectQuestionOption(current, question, optionId, checked));
  }, []);
  const enterCustomAnswer = useCallback((question: AgentInputQuestion, value: string) => {
    setAnswers((current) => enterQuestionCustomAnswer(current, question, value));
  }, []);
  return {
    answers,
    activeIndex: index,
    activeQuestion: request.questions[index] ?? null,
    isLast: index === lastIndex,
    complete: request.questions.every(({ id }) => hasQuestionAnswer(answers, id)),
    hasAnswer: (questionId) => hasQuestionAnswer(answers, questionId),
    setActiveIndex,
    selectOption,
    enterCustomAnswer,
    replaceAnswers: setAnswers,
  };
}
