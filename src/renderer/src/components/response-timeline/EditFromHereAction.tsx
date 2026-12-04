import { useEffect, useId, useRef, useState } from "react";
import { PencilLine } from "lucide-react";
import { TooltipButton } from "../TooltipButton";
import type { ChatAttachment } from "@shared/contracts";
import { composerEditDraft, type ComposerEditDraft } from "../../utils/composerEditRestore";
import { useTurnEditSurface, type TurnEditOutcome } from "./turnEditSurface";

export interface EditFromHereTarget {
  retainedTurnId: string | null;
  messageId: string;
  prompt: string;
  attachments: readonly ChatAttachment[];
  turnIndex: number;
  rolledBack: boolean;
  disabledReason: string | null;
}

type Phase = "idle" | "confirming" | "busy";

function confirmationText(draft: ComposerEditDraft): string {
  const rewind = "Rewind the chat to before this message.";
  if (!draft.text && !draft.extras) return `${rewind} Your prompt returns to the composer.`;
  const text = draft.text ? " It replaces the current draft text, which you can get back with ↓ in the composer." : "";
  const extras = draft.extras ? " Attachments and context already in the composer stay there and are sent with it." : "";
  return `${rewind} Your prompt returns to the composer.${text}${extras}`;
}

export function EditFromHereAction({
  target,
  onPhaseChange,
}: {
  target: EditFromHereTarget;
  onPhaseChange?: (active: boolean) => void;
}): React.JSX.Element | null {
  const surface = useTurnEditSurface();
  const [phase, setPhase] = useState<Phase>("idle");
  const [restoreFiles, setRestoreFiles] = useState(false);
  const [outcome, setOutcome] = useState<TurnEditOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ComposerEditDraft>({ text: false, extras: false });
  const trigger = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const describedBy = useId();
  useEffect(() => {
    if (phase === "confirming") confirm.current?.focus();
    if (phase === "idle" && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
    onPhaseChange?.(phase !== "idle");
  }, [onPhaseChange, phase]);
  if (!surface) return null;
  const cancel = (): void => {
    if (phase === "busy") return;
    restoreFocus.current = true;
    setPhase("idle");
  };
  const rewind = async (): Promise<void> => {
    setPhase("busy");
    setError(null);
    setOutcome(null);
    try {
      setOutcome(await surface.editFromHere({
        retainedTurnId: target.retainedTurnId,
        messageId: target.messageId,
        prompt: target.prompt,
        attachments: target.attachments,
        restoreFiles,
      }));
      setPhase("idle");
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "This chat could not be rewound.");
      restoreFocus.current = true;
      setPhase("idle");
    }
  };
  if (phase !== "idle") {
    const busy = phase === "busy";
    return (
      <span
        className="turn-edit-confirm"
        role="group"
        aria-label="Confirm edit from here"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || busy) return;
          event.stopPropagation();
          cancel();
        }}
      >
        <span id={describedBy} className="turn-edit-confirm-text">{confirmationText(draft)}</span>
        <label className="turn-edit-files-toggle">
          <input
            type="checkbox"
            checked={restoreFiles}
            disabled={busy}
            onChange={(event) => setRestoreFiles(event.currentTarget.checked)}
          />
          <span>Also restore files</span>
        </label>
        <button type="button" className="turn-edit-confirm-action" disabled={busy} onClick={cancel}>Cancel</button>
        <button
          ref={confirm}
          type="button"
          className="turn-edit-confirm-action is-primary"
          aria-describedby={describedBy}
          disabled={busy}
          onClick={() => { void rewind(); }}
        >
          {busy ? "Rewinding…" : "Rewind and edit"}
        </button>
      </span>
    );
  }
  const disabled = target.disabledReason !== null;
  return (
    <>
      {!target.rolledBack && <TooltipButton
        ref={trigger}
        className="turn-user-request-action"
        tooltip={target.disabledReason ?? "Edit from here"}
        aria-label={`Edit from here (Turn ${target.turnIndex})`}
        aria-disabled={disabled || undefined}
        describeTooltip={disabled}
        onClick={() => {
          if (disabled) return;
          setError(null);
          setOutcome(null);
          setDraft(composerEditDraft(surface.conversationId));
          setPhase("confirming");
        }}
      >
        <PencilLine size={14} aria-hidden="true" />
      </TooltipButton>}
      {outcome && (
        <span className="turn-edit-outcome" role="status" data-warning={outcome.warning || undefined}>
          {outcome.message}
        </span>
      )}
      {error && <span className="turn-edit-outcome" role="alert" data-warning="">{error}</span>}
    </>
  );
}
