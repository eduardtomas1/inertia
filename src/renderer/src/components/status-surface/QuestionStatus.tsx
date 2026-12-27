import { useId, useLayoutEffect, useRef } from "react";
import { ArrowRight, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";
import { MAX_AGENT_INPUT_ANSWER_CHARS } from "@shared/agent-input-limits";
import { LoadingMark } from "../ui";
import "../composer/SendButton.css";
import { questionSummary } from "./requestSummaries";
import { focusStatusElement, STATUS_AUTOFOCUS_ATTRIBUTE, StatusItem } from "./StatusSurface";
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
  focusStatusElement(options[next]);
}

function QuestionBody({
  controller,
  questionId,
}: {
  controller: QuestionStatusController;
  questionId: string;
}): React.JSX.Element {
  const { question, index, total, selected, busy, waiting } = controller;
  const baseId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLSpanElement>(null);
  const focusIndex = Math.max(0, question.options.findIndex(({ id }) => selected.includes(id)));
  const shownIndex = useRef(index);
  const clickedQuestion = useRef<string | null>(null);
  const header = question.header.trim();
  useLayoutEffect(() => {
    if (shownIndex.current === index) return;
    shownIndex.current = index;
    const item = bodyRef.current?.closest(".status-item");
    const active = document.activeElement;
    const elsewhere = active !== null && active !== document.body && active.isConnected && !item?.contains(active);
    if (elsewhere || pagerRef.current?.contains(active)) return;
    focusStatusElement(item?.querySelector<HTMLElement>(`[${STATUS_AUTOFOCUS_ATTRIBUTE}]`));
  }, [index]);
  return (
    <div ref={bodyRef} className="status-question">
      <div className="status-panel-heading">
        <div className="status-question-copy">
          {header && header !== question.question.trim() && <p className="status-question-header">{header}</p>}
          <p id={questionId} className="status-panel-title">{question.question}</p>
        </div>
        {total > 1 && (
          <span ref={pagerRef} className="status-stepper" role="group" aria-label="Question navigation">
            <button
              type="button"
              className="status-icon-action"
              aria-label="Previous question"
              aria-disabled={busy || index === 0}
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
              aria-disabled={busy || index === total - 1 || !controller.canAdvance}
              onClick={() => controller.goTo(index + 1)}
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      {question.options.length > 0 && (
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
                key={`${question.id}\u0000${option.id}`}
                className="status-question-option"
                role={question.allowMultiple ? "checkbox" : "radio"}
                aria-checked={checked}
                aria-describedby={descriptionId}
                aria-keyshortcuts={optionIndex < 9 ? String(optionIndex + 1) : undefined}
                aria-disabled={busy || waiting}
                tabIndex={optionIndex === focusIndex ? 0 : -1}
                data-question-option={option.id}
                {...(optionIndex === focusIndex ? { [STATUS_AUTOFOCUS_ATTRIBUTE]: "" } : {})}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                  if (event.repeat || controller.confirm(option.id)) event.preventDefault();
                }}
                onClick={(event) => {
                  if (event.detail > 1 && clickedQuestion.current !== question.id) return;
                  clickedQuestion.current = question.id;
                  controller.choose(option.id);
                }}
              >
                <span className="status-question-mark" aria-hidden="true" />
                <span className="status-question-option-copy">
                  <span className="status-question-option-label">{option.label}</span>
                  {option.description && option.description !== option.label && (
                    <span id={descriptionId} className="status-question-option-description">{option.description}</span>
                  )}
                </span>
                {optionIndex < 9 && (
                  <kbd className="kbd-chip status-question-key" aria-hidden="true">{optionIndex + 1}</kbd>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function QuestionAnswer({
  request,
  controller,
}: {
  request: AgentInputRequest;
  controller: QuestionStatusController;
}): React.JSX.Element {
  const { question, busy, waiting } = controller;
  const hasOptions = question.options.length > 0;
  return (
    <>
      <form
        className="status-panel-actions"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          void controller.submit();
        }}
      >
        {controller.customAllowed ? (
          <label className="status-panel-field" data-multiline="">
            <span className="visually-hidden">Your answer</span>
            <textarea
              rows={1}
              maxLength={MAX_AGENT_INPUT_ANSWER_CHARS}
              value={controller.customAnswer}
              placeholder={hasOptions ? "Or type an answer" : "Type your answer"}
              autoComplete="off"
              readOnly={busy}
              data-question-answer=""
              {...(hasOptions ? {} : { [STATUS_AUTOFOCUS_ATTRIBUTE]: "" })}
              onChange={(event) => controller.setCustomAnswer(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.altKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!event.repeat) void controller.submit();
              }}
            />
          </label>
        ) : <span className="status-panel-spacer" />}
        <button
          type="submit"
          className="icon-button send-button"
          data-motion-state={busy ? "sending" : "send"}
          aria-label={controller.actionLabel}
          aria-busy={busy || undefined}
          aria-disabled={busy || waiting || !controller.canAdvance}
        >
          {busy
            ? <LoadingMark className="composer-send-motion-icon" size={16} aria-hidden="true" />
            : controller.actionLabel === "Next"
              ? <ArrowRight className="composer-send-motion-icon" size={16} aria-hidden="true" />
              : <ArrowUp className="composer-send-motion-icon" size={16} aria-hidden="true" />}
        </button>
      </form>
      {request.autoResolutionMs !== null && (
        <p className="status-panel-footnote">May resolve automatically if left unanswered</p>
      )}
    </>
  );
}

export function QuestionStatus({
  request,
  onRespond,
}: {
  request: AgentInputRequest;
  onRespond: RespondToQuestion;
}): React.JSX.Element | null {
  const controller = useQuestionStatus({ request, onRespond });
  const questionId = useId();
  if (!controller) return null;
  return (
    <StatusItem
      {...questionSummary(request, controller.question)}
      busy={controller.busy}
      onKeyDown={(event, expanded) => {
        if (!expanded) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.defaultPrevented) {
          event.preventDefault();
          void controller.submit();
          return;
        }
        controller.chooseFromKey(event);
      }}
      footer={<QuestionAnswer request={request} controller={controller} />}
    >
      <QuestionBody controller={controller} questionId={questionId} />
    </StatusItem>
  );
}
