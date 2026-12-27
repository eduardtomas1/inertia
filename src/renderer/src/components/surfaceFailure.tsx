import { useId, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { RefreshCw } from "lucide-react";

import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { captureModalFocus } from "../utils/modalFocus";
import { DialogShell } from "./DialogShell";
import { IconButton } from "./ui";
import "./SurfaceFailure.css";

export type SurfaceFailure<Props> = (props: Props, retry: () => void) => ReactNode;

interface SurfaceFailureProps {
  name: string;
  onRetry: () => void;
}

export function SurfaceFailureNotice({ name, onRetry }: SurfaceFailureProps): React.JSX.Element {
  return (
    <div className="surface-failure" role="alert">
      <p>{name} could not be loaded.</p>
      <button type="button" className="secondary-button" onClick={onRetry}>Retry</button>
    </div>
  );
}

export function SurfaceFailureDialog({ name, onRetry, onClose, containerRef }: SurfaceFailureProps & {
  onClose: () => void;
  containerRef?: Ref<HTMLDivElement>;
}): React.JSX.Element {
  const titleId = useId();
  const retryRef = useRef<HTMLButtonElement>(null);
  useNativePreviewSuspension(true);
  useLayoutEffect(() => {
    const restore = captureModalFocus();
    retryRef.current?.focus();
    return restore;
  }, []);
  return createPortal(
    <div ref={containerRef}>
      <DialogShell
        className="surface-failure-dialog"
        titleId={titleId}
        title={`${name} could not be loaded`}
        onDismiss={onClose}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
        footer={(
          <>
            <button type="button" className="secondary-button" onClick={onClose}>Close</button>
            <button ref={retryRef} type="button" className="primary-button" onClick={onRetry}>Retry</button>
          </>
        )}
      >
        <p>Try again now, or close this and come back to it later.</p>
      </DialogShell>
    </div>,
    document.body,
  );
}

export function SurfaceFailurePopover(props: SurfaceFailureProps): React.JSX.Element {
  return <div className="header-popover"><SurfaceFailureNotice {...props} /></div>;
}

export function SurfaceFailureMenuItem({ name, onRetry }: SurfaceFailureProps): React.JSX.Element {
  return (
    <button type="button" role="menuitem" className="header-menu-item" onClick={onRetry}>
      <RefreshCw size={14} aria-hidden="true" />
      <span>{name} could not be loaded. Retry</span>
    </button>
  );
}

export function SurfaceFailureControl({ name, onRetry }: SurfaceFailureProps): React.JSX.Element {
  return (
    <IconButton label={`${name} could not be loaded. Retry`} onClick={onRetry}>
      <RefreshCw size={16} aria-hidden="true" />
    </IconButton>
  );
}

const failedWith = (Failure: (props: SurfaceFailureProps) => React.JSX.Element) => (
  (name: string): SurfaceFailure<object> => (_props, retry) => <Failure name={name} onRetry={retry} />
);

export const failedNotice = failedWith(SurfaceFailureNotice);
export const failedPopover = failedWith(SurfaceFailurePopover);
export const failedMenuItem = failedWith(SurfaceFailureMenuItem);
export const failedControl = failedWith(SurfaceFailureControl);

export function failedDialog(name: string): SurfaceFailure<{ onClose: () => void }> {
  return ({ onClose }, retry) => <SurfaceFailureDialog name={name} onRetry={retry} onClose={onClose} />;
}

export function failedFloatingMenu(name: string): SurfaceFailure<{
  onDismiss: (reason: "selection") => void;
  onSetPopover?: (node: HTMLDivElement | null) => void;
}> {
  return ({ onDismiss, onSetPopover }, retry) => (
    <SurfaceFailureDialog
      name={name}
      onRetry={retry}
      onClose={() => onDismiss("selection")}
      containerRef={onSetPopover}
    />
  );
}

export function failedQuietly(): null {
  return null;
}

export function failedToBoundary(): never {
  throw new Error("Part of this window could not be loaded.");
}
