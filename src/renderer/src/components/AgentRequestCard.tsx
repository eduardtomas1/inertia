import { useRef, useState } from "react";
import { ChevronLeft, MessageCircleQuestion } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { buildAgentInputAnswers, inputRequestTitle } from "../utils/agentInput";
import { runRequestResponse } from "./agent-request/requestResponse";
import { questionCustomAnswer, useAgentQuestionState } from "./agent-request/useAgentQuestionState";
import "./agent-request/AgentRequestCard.css";

type InputRequestCardProps = {
  request: AgentInputRequest;
  onRespond: (request: AgentInputRequest, answers: Record<string, string[]>) => Promise<void>;
};

export function InputRequestCard({ request, onRespond }: InputRequestCardProps): React.JSX.Element {
  const state = useAgentQuestionState(request);
  const { answers, activeIndex, isLast, complete, hasAnswer, setActiveIndex, selectOption, enterCustomAnswer } = state;
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const activeQuestionComplete = hasAnswer(request.questions[activeIndex]?.id ?? "");

  const submit = (): void => {
    if (!complete || busy) return;
    void runRequestResponse(cardRef.current, setBusy, () => onRespond(request, buildAgentInputAnswers(request, answers)));
  };

  return (
    <section
      ref={cardRef}
      id={`agent-input-request-${request.id}`}
      className="agent-request-card agent-input-card is-question"
      role="region"
      aria-busy={busy}
      aria-labelledby={`input-${request.id}`}
      data-agent-request-kind="input"
      data-agent-request-state="question"
    >
      <div className="agent-request-heading">
        <MessageCircleQuestion className="agent-request-icon" size={16} aria-hidden="true" />
        <span className="agent-request-title">
          <span className="agent-request-eyebrow">Question</span>
          <strong id={`input-${request.id}`}>{inputRequestTitle(request.providerId)}</strong>
        </span>
      </div>
      <div className="agent-input-questions">
        {request.questions.slice(activeIndex, activeIndex + 1).map((question) => {
          const selected = answers[question.id] ?? [];
          return (
            <fieldset className="agent-input-question" key={question.id} disabled={busy}>
              <legend>{question.header.trim() && <span className="agent-input-question-header">{question.header}</span>}{question.question}</legend>
              {question.options.length > 0 && (
                <div className="agent-input-options">
                  {question.options.map((option) => (
                    <label key={option.id}>
                      <input
                        type={question.allowMultiple ? "checkbox" : "radio"}
                        name={`${request.id}-${question.id}`}
                        value={option.id}
                        checked={selected.includes(option.id)}
                        onChange={(event) => selectOption(question, option.id, event.target.checked)}
                      />
                      <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
                    </label>
                  ))}
                </div>
              )}
              {(question.options.length === 0 || question.isOther) && (
                <input
                  className="agent-input-text"
                  type={question.isSecret ? "password" : "text"}
                  autoComplete="off"
                  autoCapitalize={question.isSecret ? "none" : undefined}
                  spellCheck={question.isSecret ? false : undefined}
                  value={questionCustomAnswer(answers, question)}
                  maxLength={4_000}
                  placeholder={question.isOther && question.options.length > 0 ? "Or enter another answer" : "Your answer"}
                  aria-label={question.question}
                  onChange={(event) => enterCustomAnswer(question, event.target.value)}
                />
              )}
            </fieldset>
          );
        })}
      </div>
      {request.autoResolutionMs !== null && <p className="agent-request-note">This question may resolve automatically if left unanswered.</p>}
      {request.questions.length > 0 && (
        <div className="agent-input-footer">
          <div className="agent-input-pager" aria-label="Question navigation">
            <button
              type="button"
              className="agent-input-page-arrow"
              aria-label="Previous question"
              disabled={busy || activeIndex === 0}
              onClick={() => setActiveIndex(activeIndex - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span className="agent-input-page-dots">
              {request.questions.map((question, questionIndex) => (
                <button
                  type="button"
                  aria-label={`Go to question ${questionIndex + 1}`}
                  aria-current={questionIndex === activeIndex}
                  data-answered={hasAnswer(question.id)}
                  disabled={busy}
                  onClick={() => setActiveIndex(questionIndex)}
                  key={question.id}
                />
              ))}
            </span>
          </div>
          <div className="agent-request-actions">
            <button
              type="button"
              className="primary-button"
              disabled={busy || (isLast ? !complete : !activeQuestionComplete)}
              onClick={() => isLast ? submit() : setActiveIndex(activeIndex + 1)}
            >
              {isLast ? "Continue" : "Next"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
