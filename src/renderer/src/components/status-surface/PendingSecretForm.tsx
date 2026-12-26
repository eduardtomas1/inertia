import { useId, useLayoutEffect, useRef } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import type { SecretRequestReference } from "@shared/agent-secrets";
import {
  SECRET_REQUEST_PLACEHOLDER,
  secretRequestFootnote,
} from "../../utils/response-timeline/secretRequestForm";
import { STATUS_AUTOFOCUS_ATTRIBUTE } from "./StatusSurface";

export type SecretFormBusy = "saving" | "declining" | null;

export function PendingSecretForm({
  reference,
  titleId,
  draft,
  revision,
  filled,
  revealed,
  busy,
  error,
  onDraftChange,
  onRevealedChange,
  onSubmit,
  onDecline,
}: {
  reference: SecretRequestReference;
  titleId: string;
  draft: React.RefObject<string>;
  revision: number;
  filled: boolean;
  revealed: boolean;
  busy: SecretFormBusy;
  error: string | null;
  onDraftChange: (value: string) => void;
  onRevealedChange: (revealed: boolean) => void;
  onSubmit: () => void;
  onDecline: () => void;
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const selectionRef = useRef<{ start: number; end: number; direction?: "forward" | "backward" | "none" } | null>(null);
  const footnoteId = useId();
  const errorId = useId();

  useLayoutEffect(() => {
    if (inputRef.current) inputRef.current.value = draft.current;
  }, [draft, revision]);

  useLayoutEffect(() => {
    const selection = selectionRef.current;
    selectionRef.current = null;
    const input = inputRef.current;
    if (!selection || !input) return;
    input.setSelectionRange(selection.start, selection.end, selection.direction);
  }, [revealed]);

  const toggleReveal = (): void => {
    const input = inputRef.current;
    if (input && input.selectionStart !== null && input.selectionEnd !== null) {
      selectionRef.current = {
        start: input.selectionStart,
        end: input.selectionEnd,
        direction: input.selectionDirection ?? undefined,
      };
    }
    onRevealedChange(!revealed);
  };

  const focusInput = (event: React.MouseEvent<HTMLElement>): void => {
    const target = event.target as HTMLElement;
    if (target.closest("input, button, a, textarea, select")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    inputRef.current?.focus();
  };

  const unavailable = busy !== null;
  return (
    <form
      className="status-secret-form"
      autoComplete="off"
      noValidate
      aria-busy={unavailable}
      onClick={focusInput}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="status-panel-field" data-invalid={error ? "true" : undefined}>
        <input
          ref={inputRef}
          type={revealed ? "text" : "password"}
          name="agent-secret"
          placeholder={SECRET_REQUEST_PLACEHOLDER}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          readOnly={unavailable}
          aria-labelledby={titleId}
          aria-describedby={[`${titleId}-description`, error ? errorId : null, footnoteId].filter(Boolean).join(" ")}
          aria-invalid={error ? true : undefined}
          data-1p-ignore=""
          data-lpignore="true"
          data-bwignore=""
          {...{ [STATUS_AUTOFOCUS_ATTRIBUTE]: "" }}
          onChange={(event) => onDraftChange(event.currentTarget.value)}
        />
        <button
          type="button"
          className="status-icon-action"
          aria-pressed={revealed}
          aria-label={revealed ? "Hide secret" : "Show secret"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggleReveal}
        >
          {revealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
        </button>
      </div>
      {error && <p id={errorId} className="status-panel-error" role="alert">{error}</p>}
      <div className="status-panel-actions">
        <button
          type="button"
          className="status-panel-button"
          aria-disabled={unavailable}
          onClick={() => { if (!unavailable) onDecline(); }}
        >
          {busy === "declining" ? "Declining…" : "Decline"}
        </button>
        <button type="submit" className="status-panel-button" data-emphasis="primary" aria-disabled={unavailable || !filled}>
          {busy === "saving" ? "Saving…" : "Save securely"}
        </button>
      </div>
      <p id={footnoteId} className="status-panel-footnote">
        <ShieldCheck size={14} aria-hidden="true" />
        <span>{secretRequestFootnote(reference.ttlHours)}</span>
      </p>
    </form>
  );
}
