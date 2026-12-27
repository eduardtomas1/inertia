import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Check } from "lucide-react";
import { surfaceIcons } from "./workspacePanelIcons";
import { HintButton } from "./HintButton";

import { modalIsOpen } from "../utils/modalIsOpen";
import { prefetchWorkspaceTool } from "./lazySurfaceLoaders";
import type { WorkspacePanelTab } from "./workspacePanelTypes";
import {
  surfaceShortcutActionForKey,
  surfaceShortcutTargetsTypingContext,
} from "../utils/rightPanelSurfaces";

export interface SurfaceAction {
  surface: WorkspacePanelTab;
  label: string;
  shortcut: string;
  available: boolean;
  reason?: string;
  badge: number;
}

export interface UnavailableSurfaceNote {
  reason: string;
  labels: string[];
}

export function unavailableSurfaceNotes(actions: readonly SurfaceAction[]): UnavailableSurfaceNote[] {
  const notes = new Map<string, string[]>();
  for (const action of actions) {
    if (action.available || !action.reason) continue;
    const labels = notes.get(action.reason);
    if (labels) labels.push(action.label);
    else notes.set(action.reason, [action.label]);
  }
  return [...notes].map(([reason, labels]) => ({ reason, labels }));
}

const LAUNCHER_SHORTCUT_BLOCKING_LAYERS = [
  '[role="menu"]:not([hidden])',
  ".composer-popover",
].join(",");

export function RightPanelLauncher({
  actions,
  onOpen,
  active = true,
}: {
  actions: readonly SurfaceAction[];
  onOpen: (surface: WorkspacePanelTab) => void;
  /** False while the host panel is hidden; the shortcuts then stay disarmed. */
  active?: boolean;
}): React.JSX.Element {
  const [highlight, setHighlight] = useState(-1);
  const notesId = useId();
  const availableActions = actions.filter((action) => action.available);
  const notes = unavailableSurfaceNotes(actions);
  const highlightIndex = availableActions.length === 0
    ? -1
    : Math.min(highlight, availableActions.length - 1);
  const shortcutActionsRef = useRef(availableActions);
  const onOpenRef = useRef(onOpen);
  useEffect(() => {
    shortcutActionsRef.current = availableActions;
    onOpenRef.current = onOpen;
  });
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent): void => {
      const action = surfaceShortcutActionForKey(shortcutActionsRef.current, event);
      if (!action) return;
      if (modalIsOpen() || document.querySelector(LAUNCHER_SHORTCUT_BLOCKING_LAYERS)) return;
      const target = event.target;
      if (target instanceof Element && surfaceShortcutTargetsTypingContext(target)) return;
      event.preventDefault();
      event.stopPropagation();
      onOpenRef.current(action.surface);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [active]);
  const focusOnMount = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const active = document.activeElement;
    if (
      !active
      || active === document.body
      || active.closest("[data-panel-layout-controls]")
      || node.closest(".workspace-panel")?.contains(active)
    ) {
      node.focus({ preventScroll: true });
    }
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (availableActions.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      setHighlight((highlightIndex + 1) % availableActions.length);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      setHighlight(highlightIndex === -1
        ? availableActions.length - 1
        : (highlightIndex - 1 + availableActions.length) % availableActions.length);
      return;
    }
    if (event.key === "Enter") {
      if (event.target !== event.currentTarget) return;
      const action = availableActions[highlightIndex];
      if (!action) return;
      event.preventDefault();
      onOpen(action.surface);
    }
  };
  const highlighted = availableActions[highlightIndex] ?? null;

  return (
    <div
      ref={focusOnMount}
      className="workspace-panel-launcher"
      tabIndex={0}
      role="group"
      aria-label="Open a surface"
      aria-describedby={notes.length > 0 ? notesId : undefined}
      aria-keyshortcuts={availableActions.map((action) => action.shortcut).join(" ")}
      data-surface-launcher-keys={availableActions.map((action) => action.shortcut).join("")}
      onKeyDown={handleKeyDown}
    >
      <div className="workspace-panel-launcher-list">
        {availableActions.map((action) => (
          <button
            type="button"
            key={action.surface}
            className={highlighted === action ? "is-highlighted" : undefined}
            aria-keyshortcuts={action.shortcut}
            onPointerEnter={() => prefetchWorkspaceTool(action.surface)}
            onFocus={() => prefetchWorkspaceTool(action.surface)}
            onClick={() => onOpen(action.surface)}
          >
            {surfaceIcons[action.surface]}
            <span>{action.label}</span>
            {action.badge > 0 && (
              <small>{action.surface === "agents" ? `${action.badge} active` : action.badge}</small>
            )}
            <kbd>{action.shortcut}</kbd>
          </button>
        ))}
        {notes.length > 0 && (
          <div className="workspace-panel-launcher-notes" id={notesId}>
            {notes.map(({ reason, labels }) => (
              <p key={reason}>
                <span>{labels.join(", ")}</span>
                {" "}
                {reason}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function AddSurfaceMenuItems({
  actions,
  openSurfaces = [],
  onOpen,
}: {
  actions: readonly SurfaceAction[];
  openSurfaces?: readonly WorkspacePanelTab[];
  onOpen: (surface: WorkspacePanelTab) => void;
}): React.JSX.Element {
  return (
    <>
      {actions.map((action) => {
        const open = openSurfaces.includes(action.surface);
        return (
          <HintButton
            key={action.surface}
            hint={action.available ? undefined : action.reason}
            role="menuitem"
            aria-disabled={!action.available || undefined}
            aria-keyshortcuts={action.shortcut}
            onPointerEnter={() => {
              if (action.available) prefetchWorkspaceTool(action.surface);
            }}
            onClick={() => {
              if (action.available) onOpen(action.surface);
            }}
          >
            {surfaceIcons[action.surface]}
            <span>
              {action.label}
              {open && <span className="visually-hidden">, open</span>}
            </span>
            {open && <Check size={14} aria-hidden="true" />}
            <kbd>{action.shortcut}</kbd>
          </HintButton>
        );
      })}
    </>
  );
}
