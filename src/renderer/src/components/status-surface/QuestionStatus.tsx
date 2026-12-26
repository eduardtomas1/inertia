import { useId, useLayoutEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, MessageCircleQuestion } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { inputRequestTitle } from "../../utils/agentInput";
import { questionStatusId } from "../agent-request/questionStatusRequests";
import { STATUS_AUTOFOCUS_ATTRIBUTE, StatusItem } from "./StatusSurface";
import { useQuestionStatus, type QuestionStatusController, type RespondToQuestion } from "./useQuestionStatus";

function moveOptionFocus(event: React.KeyboardEvent<HTMLElement>): void {
  const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-question-option]")];
  const current = options.indexOf(document.activeElement as HTMLButtonElement);
  const last = options.length - 1;
  const next = event.key === "ArrowDown" || event.key === "ArrowRight" ? (current >= last ? 0 : current + 1)
    : event.key === "ArrowUp" || event.key === "ArrowLeft" ? (current <= 0 ? last : current - 1)
    : event.key === "Home" ? 0
    : event.key === "End" ? last
    : null;
  if (next === null || options.length === 0) return;
  event.preventDefault();
  options[next]?.focus();
}

function QuestionPanel({
  request,
  controller,
}: {
  request: AgentInputRequest;
  controller: QuestionStatusController;
}): React.JSX.Element {
  const { question, index, total, selected, busy } = controller;
  const baseId = useId();
  const questionId = `${baseId}-question`;
  const panelRef = useRef<HTMLDivElement>(null);
  const focusIndex = Math.max(0, question.options.findIndex(({ id }) => selected.includes(id)));
  const hasOptions = question.options.length > 0;
  const shownIndex = useRef(index);
  useLayoutEffect(() => {
    if (shownIndex.current === index) return;
    shownIndex.current = index;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    panelRef.current
      ?.querySelector<HTMLElement>(`[${STATUS_AUTOFOCUS_ATTRIBUTE}]:not(:disabled)`)
      ?.focus({ preventScroll: true });
  }, [index]);
  return (
    <div ref={panelRef} className="status-question">
      <div className="status-panel-heading">
        <p id={questionId} className="status-panel-title">{question.question}</p>
        {total > 1 && (
          <span className="status-stepper" role="group" aria-label="Question navigation">
            <button
              type="button"
              className="status-icon-action"
              aria-label="Previous question"
              disabled={busy || index === 0}
              onClick={() => controller.goTo(index - 1)}
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <span className="status-stepper-count">
              <span className="visually-hidden">{`Question ${index + 1} of ${total}`}</span>
              <span aria-hidden="true">{index + 1}/{total}</span>
            </span>
            <button
              type="button"
              className="status-icon-action"
              aria-label="Next question"
              disabled={busy || index === total - 1 || !controller.canAdvance}
              onClick={() => controller.goTo(index + 1)}
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      {hasOptions && (
        <div
          className="status-question-options"
          role={question.allowMultiple ? "group" : "radiogroup"}
          aria-labelledby={questionId}
          onKeyDown={moveOptionFocus}
        >
          {question.options.map((option, optionIndex) => {
            const checked = selected.includes(option.id);
            const descriptionId = option.description ? `${baseId}-option-${optionIndex}` : undefined;
            return (
              <button
                type="button"
                key={option.id}
                className="status-question-option"
                role={question.allowMultiple ? "checkbox" : "radio"}
                aria-checked={checked}
                aria-describedby={descriptionId}
                aria-keyshortcuts={optionIndex < 9 ? String(optionIndex + 1) : undefined}
                tabIndex={optionIndex === focusIndex ? 0 : -1}
                disabled={busy}
                data-question-option={option.id}
                {...(optionIndex === focusIndex ? { [STATUS_AUTOFOCUS_ATTRIBUTE]: "" } : {})}
                onClick={() => controller.choose(option.id)}
              >
                <kbd className="kbd-chip status-question-key" aria-hidden="true">
                  {optionIndex < 9 ? optionIndex + 1 : ""}
                </kbd>
                <span className="status-question-option-copy">
                  <span className="status-question-option-label">{option.label}</span>
                  {option.description && option.description !== option.label && (
                    <span id={descriptionId} className="status-question-option-description">{option.description}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <form
        className="status-panel-actions"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          void controller.submit();
        }}
      >
        {controller.customAllowed ? (
          <label className="status-panel-field">
            <span className="visually-hidden">Your answer</span>
            <input
              type="text"
              value={controller.customAnswer}
              placeholder={hasOptions ? "Or type an answer" : "Type your answer"}
              autoComplete="off"
              readOnly={busy}
              data-question-answer=""
              {...(hasOptions ? {} : { [STATUS_AUTOFOCUS_ATTRIBUTE]: "" })}
              onChange={(event) => controller.setCustomAnswer(event.currentTarget.value)}
            />
          </label>
        ) : <span className="status-panel-spacer" />}
        <button
          type="submit"
          className="status-panel-button"
          data-emphasis="primary"
          aria-busy={busy || undefined}
          disabled={busy || !controller.canAdvance}
        >
          {controller.actionLabel}
        </button>
      </form>
      {request.autoResolutionMs !== null && (
        <p className="status-panel-footnote">May resolve automatically if left unanswered</p>
      )}
    </div>
  );
}

export function QuestionStatus({
  request,
  onRespond,
  disabled = false,
}: {
  request: AgentInputRequest;
  onRespond: RespondToQuestion;
  disabled?: boolean;
}): React.JSX.Element | null {
  const controller = useQuestionStatus({ request, onRespond, disabled });
  if (!controller) return null;
  const { question } = controller;
  return (
    <StatusItem
      id={questionStatusId(request.id)}
      kind="question"
      tone="attention"
      icon={<MessageCircleQuestion size={16} />}
      title={question.header.trim() || "Question"}
      detail={question.question}
      announcement={`${inputRequestTitle(request.providerId)}: ${question.question}`}
      defaultExpanded
      busy={controller.busy}
      attributes={{
        "data-agent-request-kind": "input",
        "data-agent-request-state": "question",
        "data-agent-request-id": request.id,
      }}
      onKeyDown={(event, expanded) => {
        if (!expanded) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.defaultPrevented) {
          event.preventDefault();
          void controller.submit();
          return;
        }
        controller.chooseFromKey(event);
      }}
    >
      <QuestionPanel request={request} controller={controller} />
    </StatusItem>
  );
}
