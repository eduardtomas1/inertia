import type { ComposerPrimaryActionState } from "../../utils/composerPrimaryAction";
import type { ComposerQuestionAction } from "./useComposerQuestion";

export function ComposerSendActionsFallback({
  primaryAction,
  questionAction = null,
  compactOnReturnMode = null,
  compacting = false,
  awaitingInput = false,
  onSubmit,
  onStop,
  onFocusInput,
}: {
  primaryAction: ComposerPrimaryActionState;
  questionAction?: ComposerQuestionAction | null;
  compactOnReturnMode?: "compact" | "full" | null;
  compacting?: boolean;
  awaitingInput?: boolean;
  onSubmit: () => Promise<void>;
  onStop: () => Promise<void>;
  onFocusInput?: () => void;
}): React.JSX.Element {
  if (questionAction) {
    return (
      <button
        type="button"
        aria-label={questionAction.label}
        className="icon-button send-button has-label"
        data-composer-action-state="answer"
        aria-busy={questionAction.busy}
        disabled={questionAction.disabled || questionAction.busy}
        onClick={() => void onSubmit()}
      >
        <span className="send-button-label" aria-hidden="true">{questionAction.label}</span>
      </button>
    );
  }
  const stopping = primaryAction === "stop-pending";
  const stopAndSend = primaryAction === "stop-and-send";
  const stop = primaryAction === "stop-ready" || stopping;
  const submitting = primaryAction === "submitting";
  const resting = primaryAction === "send-disabled" && awaitingInput;
  const primaryLabel = stopAndSend
    ? "Stop and send"
    : stop
    ? stopping ? "Stopping agent" : "Stop agent"
    : submitting
    ? compacting ? "Compacting before sending" : "Sending message"
    : primaryAction === "send-ready" && compactOnReturnMode
    ? compactOnReturnMode === "compact" ? "Compact and send" : "Send"
    : "Send message";
  return (
    <button
        type="button"
        aria-label={primaryLabel}
        className={`icon-button send-button${stop || stopAndSend ? " stop-button" : ""}${
          submitting ? " send-button-loading" : ""
        }`}
        data-composer-action-state={primaryAction}
        aria-busy={stopping || submitting}
        aria-disabled={resting || undefined}
        onClick={() => {
          if (stop) void onStop();
          else if (resting) onFocusInput?.();
          else void onSubmit();
        }}
        disabled={submitting || (primaryAction === "send-disabled" && !resting)}
      >
        <span aria-hidden="true">{stop || stopAndSend ? "■" : submitting ? "…" : "↑"}</span>
    </button>
  );
}
