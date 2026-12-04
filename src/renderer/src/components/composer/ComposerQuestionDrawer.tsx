import { useEffect, useEffectEvent, useId } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, MessageCircleQuestion } from "lucide-react";
import { inputRequestTitle } from "../../utils/agentInput";
import { questionDrawerElementId, registerQuestionDrawerExpander } from "../agent-request/questionDrawer";
import { hasQuestionAnswer } from "../agent-request/useAgentQuestionState";
import type { ComposerQuestionController } from "./useComposerQuestion";
import "./ComposerQuestionDrawer.css";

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

export function ComposerQuestionDrawer({
  controller,
  onReturnToEditor,
}: {
  controller: ComposerQuestionController;
  onReturnToEditor: () => void;
}): React.JSX.Element {
  const { request, question, index, collapsed, busy, selected } = controller;
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const questionId = `${baseId}-question`;
  const bodyId = `${baseId}-body`;
  const total = request.questions.length;
  const focusIndex = Math.max(0, question.options.findIndex(({ id }) => selected.includes(id)));
  const header = question.header.trim();
  const optionCount = Math.min(question.options.length, 9);
  const expand = useEffectEvent(() => controller.expand());
  useEffect(() => registerQuestionDrawerExpander(request.id, () => expand()), [request.id]);
  return (
    <section
      id={questionDrawerElementId(request.id)}
      className="composer-question-drawer"
      aria-labelledby={titleId}
      aria-busy={busy}
      data-agent-request-kind="input"
      data-agent-request-state="question"
      data-collapsed={collapsed || undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        onReturnToEditor();
      }}
    >
      <span className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {`${inputRequestTitle(request.providerId)}: ${question.question}`}
      </span>
      <div className="composer-question-header">
        <button
          type="button"
          className="composer-question-toggle"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={controller.toggleCollapsed}
        >
          <MessageCircleQuestion className="composer-question-icon" size={14} aria-hidden="true" />
          <span id={titleId} className="composer-question-title">
            <span className="composer-question-eyebrow">{header || "Question"}</span>
            {collapsed && <span className="composer-question-peek">{question.question}</span>}
          </span>
          <ChevronDown className="composer-question-chevron" size={14} aria-hidden="true" />
        </button>
        {total > 1 && (
          <span className="composer-question-pager" role="group" aria-label="Question navigation">
            <button
              type="button"
              className="composer-question-page"
              aria-label="Previous question"
              disabled={busy || index === 0}
              onClick={() => controller.goTo(index - 1)}
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <span className="composer-question-count">
              <span className="visually-hidden">{`Question ${index + 1} of ${total}`}</span>
              <span aria-hidden="true">{index + 1}/{total}</span>
            </span>
            <button
              type="button"
              className="composer-question-page"
              aria-label="Next question"
              disabled={busy || index === total - 1 || (!hasQuestionAnswer(controller.answers, question.id) && !controller.customActive)}
              onClick={() => controller.goTo(index + 1)}
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      <div id={bodyId} className="composer-question-body" hidden={collapsed}>
        <p id={questionId} className="composer-question-text">{question.question}</p>
        {question.options.length > 0 && (
          <div
            className="composer-question-options"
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
                  className="composer-question-option"
                  role={question.allowMultiple ? "checkbox" : "radio"}
                  aria-checked={checked}
                  aria-describedby={descriptionId}
                  aria-keyshortcuts={optionIndex < 9 ? String(optionIndex + 1) : undefined}
                  tabIndex={optionIndex === focusIndex ? 0 : -1}
                  disabled={busy}
                  data-question-option={option.id}
                  onClick={() => controller.choose(option.id)}
                >
                  <span className="composer-question-mark" data-multiple={question.allowMultiple || undefined} aria-hidden="true" />
                  <span className="composer-question-option-copy">
                    <span className="composer-question-option-label">{option.label}</span>
                    {option.description && option.description !== option.label && (
                      <span id={descriptionId} className="composer-question-option-description">{option.description}</span>
                    )}
                  </span>
                  {optionIndex < 9 && <kbd className="composer-question-key" aria-hidden="true">{optionIndex + 1}</kbd>}
                </button>
              );
            })}
          </div>
        )}
        <p className="composer-question-hint">
          {optionCount > 0 && <span>{optionCount === 1 ? "1 to choose" : `1–${optionCount} to choose`}</span>}
          <span>Enter to {controller.action.label === "Submit" ? "submit" : "continue"}</span>
          {request.autoResolutionMs !== null && <span>May resolve automatically if left unanswered</span>}
        </p>
      </div>
    </section>
  );
}
