import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, X } from "lucide-react";
import {
  resolveStatusSurface,
  statusAnnouncementPoliteness,
  stepStatusSurface,
  type StatusEntry,
  type StatusKind,
  type StatusTone,
} from "./statusSurfaceModel";
import "./StatusSurface.css";

interface StatusSurfaceController {
  upsert: (entry: Omit<StatusEntry, "sequence">) => void;
  remove: (id: string) => void;
  host: HTMLElement | null;
  setHost: (host: HTMLElement | null) => void;
  activeId: string | null;
  activeKind: StatusKind | null;
  announcement: string;
  position: number;
  total: number;
  step: (direction: 1 | -1) => void;
  reveal: (id: string) => boolean;
  keepFocus: (item: HTMLElement | null) => void;
  isExpanded: (id: string, fallback: boolean) => boolean;
  setExpanded: (id: string, expanded: boolean) => void;
  returnFocus: () => void;
  setReturnFocus: (returnFocus: (() => void) | null) => void;
}

const StatusSurfaceContext = createContext<StatusSurfaceController | null>(null);

export const STATUS_AUTOFOCUS_ATTRIBUTE = "data-status-autofocus";

function focusStatusTarget(host: HTMLElement | null): boolean {
  const target = host?.querySelector<HTMLElement>(`[${STATUS_AUTOFOCUS_ATTRIBUTE}]:not(:disabled)`)
    ?? host?.querySelector<HTMLElement>(".status-toggle, .status-row button:not(:disabled)")
    ?? null;
  target?.focus({ preventScroll: true });
  return target !== null && document.activeElement === target;
}

export function StatusSurfaceProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const registry = useRef(new Map<string, StatusEntry>());
  const sequence = useRef(0);
  const previousActiveId = useRef<string | null>(null);
  const locked = useRef(false);
  const [version, bump] = useReducer((current: number) => current + 1, 0);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [expansion, setExpansion] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  const upsert = useCallback((entry: Omit<StatusEntry, "sequence">): void => {
    const current = registry.current.get(entry.id);
    if (current && current.kind === entry.kind && current.announcement === entry.announcement) return;
    registry.current.set(entry.id, { ...entry, sequence: current?.sequence ?? ++sequence.current });
    bump();
  }, []);
  const remove = useCallback((id: string): void => {
    if (registry.current.delete(id)) bump();
  }, []);

  const state = resolveStatusSurface({
    entries: registry.current.values(),
    previousActiveId: previousActiveId.current,
    pinnedId,
    locked: locked.current,
  });
  previousActiveId.current = state.activeId;
  const active = state.ordered.find(({ id }) => id === state.activeId) ?? null;
  const stateRef = useRef(state);
  stateRef.current = state;
  const hostRef = useRef(host);
  hostRef.current = host;
  const returnFocusRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    if (pinnedId !== null && !registry.current.has(pinnedId)) setPinnedId(null);
    if (!locked.current || hostRef.current?.contains(document.activeElement)) return;
    locked.current = false;
    if (document.activeElement === null || document.activeElement === document.body) returnFocusRef.current?.();
    bump();
  }, [version, pinnedId, expansion]);

  const step = useCallback((direction: 1 | -1): void => {
    const next = stepStatusSurface(stateRef.current, direction);
    if (next === null) return;
    const hadFocus = Boolean(hostRef.current?.contains(document.activeElement));
    flushSync(() => setPinnedId(next));
    if (hadFocus) {
      const control = hostRef.current?.querySelector<HTMLElement>(
        direction === 1 ? "[data-status-step=\"next\"]" : "[data-status-step=\"previous\"]",
      );
      control?.focus({ preventScroll: true });
    }
  }, []);
  const setExpanded = useCallback((id: string, expanded: boolean): void => {
    setExpansion((current) => current.get(id) === expanded ? current : new Map(current).set(id, expanded));
  }, []);
  const reveal = useCallback((id: string): boolean => {
    if (!registry.current.has(id)) return false;
    flushSync(() => {
      setPinnedId(id);
      setExpanded(id, true);
    });
    return focusStatusTarget(hostRef.current);
  }, [setExpanded]);
  const keepFocus = useCallback((item: HTMLElement | null): void => {
    if (!locked.current || !item) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const target = item.querySelector<HTMLElement>(".status-actions button")
      ?? item.querySelector<HTMLElement>(".status-toggle, .status-row button");
    target?.focus({ preventScroll: true });
  }, []);
  const isExpanded = useCallback(
    (id: string, fallback: boolean): boolean => expansion.get(id) ?? fallback,
    [expansion],
  );
  const returnFocus = useCallback((): void => returnFocusRef.current?.(), []);
  const setReturnFocus = useCallback((next: (() => void) | null): void => {
    returnFocusRef.current = next;
  }, []);
  useEffect(() => {
    if (!host) return;
    const lock = (): void => { locked.current = true; };
    const unlock = (event: FocusEvent): void => {
      if (event.relatedTarget instanceof Node && host.contains(event.relatedTarget)) return;
      locked.current = false;
      bump();
    };
    host.addEventListener("focusin", lock);
    host.addEventListener("focusout", unlock);
    return () => {
      locked.current = false;
      host.removeEventListener("focusin", lock);
      host.removeEventListener("focusout", unlock);
    };
  }, [host]);

  const controller = useMemo<StatusSurfaceController>(() => ({
    upsert,
    remove,
    host,
    setHost,
    activeId: state.activeId,
    activeKind: active?.kind ?? null,
    announcement: active?.announcement ?? "",
    position: state.position,
    total: state.total,
    step,
    reveal,
    keepFocus,
    isExpanded,
    setExpanded,
    returnFocus,
    setReturnFocus,
  }), [active?.announcement, active?.kind, host, isExpanded, keepFocus, remove, returnFocus, reveal, setExpanded, setReturnFocus, state.activeId, state.position, state.total, step, upsert]);

  return <StatusSurfaceContext.Provider value={controller}>{children}</StatusSurfaceContext.Provider>;
}

export function StatusSurfaceBoundary({ children }: { children: ReactNode }): React.JSX.Element {
  return useContext(StatusSurfaceContext)
    ? <>{children}</>
    : <StatusSurfaceProvider>{children}</StatusSurfaceProvider>;
}

export function useStatusReveal(): (id: string) => boolean {
  const controller = useContext(StatusSurfaceContext);
  return useCallback((id: string) => controller?.reveal(id) ?? false, [controller]);
}

export function useStatusSurfaceActiveKind(): StatusKind | null {
  return useContext(StatusSurfaceContext)?.activeKind ?? null;
}

export function StatusSurface({ onReturnFocus }: { onReturnFocus?: () => void }): React.JSX.Element | null {
  const controller = useContext(StatusSurfaceContext);
  const setReturnFocus = controller?.setReturnFocus;
  useEffect(() => {
    setReturnFocus?.(onReturnFocus ?? null);
    return () => setReturnFocus?.(null);
  }, [onReturnFocus, setReturnFocus]);
  if (!controller) return null;
  const assertive = controller.activeKind !== null
    && statusAnnouncementPoliteness(controller.activeKind) === "assertive";
  return (
    <div
      className="status-surface"
      data-status-surface=""
      data-status-active={controller.activeKind ?? undefined}
    >
      <span className="visually-hidden" aria-live="polite" aria-atomic="true">
        {assertive ? "" : controller.announcement}
      </span>
      <span className="visually-hidden" aria-live="assertive" aria-atomic="true">
        {assertive ? controller.announcement : ""}
      </span>
      <div className="status-surface-body" ref={controller.setHost} />
    </div>
  );
}

function StatusStepper({ controller }: { controller: StatusSurfaceController }): React.JSX.Element {
  return (
    <span className="status-stepper" role="group" aria-label="Pending items">
      <button
        type="button"
        className="status-icon-action"
        data-status-step="previous"
        aria-label="Previous pending item"
        onClick={() => controller.step(-1)}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span className="status-stepper-count">
        <span className="visually-hidden">{`Item ${controller.position} of ${controller.total}`}</span>
        <span aria-hidden="true">{controller.position}/{controller.total}</span>
      </span>
      <button
        type="button"
        className="status-icon-action"
        data-status-step="next"
        aria-label="Next pending item"
        onClick={() => controller.step(1)}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </span>
  );
}

export interface StatusItemProps {
  id: string;
  kind: StatusKind;
  tone?: StatusTone;
  icon: ReactNode;
  title: string;
  detail?: ReactNode;
  announcement?: string;
  actions?: ReactNode;
  dismiss?: { label: string; onDismiss: () => void };
  children?: ReactNode;
  defaultExpanded?: boolean;
  busy?: boolean;
  onKeyDown?: (event: React.KeyboardEvent<HTMLElement>, expanded: boolean) => void;
  attributes?: Readonly<Record<`data-${string}`, string | undefined>>;
}

export function StatusItem({
  id,
  kind,
  tone = "neutral",
  icon,
  title,
  detail,
  announcement,
  actions,
  dismiss,
  children,
  defaultExpanded = false,
  busy = false,
  onKeyDown,
  attributes,
}: StatusItemProps): React.JSX.Element | null {
  const controller = useContext(StatusSurfaceContext);
  const baseId = useId();
  const itemRef = useRef<HTMLDivElement>(null);
  const spoken = announcement ?? (typeof detail === "string" ? `${title}. ${detail}` : title);
  const upsert = controller?.upsert;
  const remove = controller?.remove;
  useLayoutEffect(() => {
    upsert?.({ id, kind, announcement: spoken });
  }, [id, kind, spoken, upsert]);
  useLayoutEffect(() => () => remove?.(id), [id, remove]);
  const keepFocus = controller?.keepFocus;
  useLayoutEffect(() => {
    keepFocus?.(itemRef.current);
  });

  if (!controller || controller.activeId !== id || !controller.host) return null;
  const hasPanel = children !== undefined && children !== null && children !== false;
  const expanded = hasPanel && controller.isExpanded(id, defaultExpanded);
  const panelId = `${baseId}-panel`;
  const titleId = `${baseId}-title`;
  const setExpanded = (next: boolean): void => controller.setExpanded(id, next);
  const toggle = (): void => {
    const next = !expanded;
    flushSync(() => setExpanded(next));
    if (!next) return;
    itemRef.current
      ?.querySelector<HTMLElement>(`.status-panel [${STATUS_AUTOFOCUS_ATTRIBUTE}]:not(:disabled)`)
      ?.focus({ preventScroll: true });
  };
  const summary = (
    <>
      <span className="status-icon" aria-hidden="true">{icon}</span>
      <span id={titleId} className="status-title">{title}</span>
      {detail !== undefined && detail !== null && detail !== false && <span className="status-detail">{detail}</span>}
    </>
  );
  return createPortal(
    <div
      ref={itemRef}
      className="status-item"
      role="group"
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
      data-status-kind={kind}
      data-status-tone={tone}
      data-status-form={expanded ? "panel" : "pill"}
      {...attributes}
      onKeyDown={(event) => {
        onKeyDown?.(event, expanded);
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (!expanded) {
          controller.returnFocus();
          return;
        }
        flushSync(() => setExpanded(false));
        itemRef.current?.querySelector<HTMLElement>(".status-toggle")?.focus({ preventScroll: true });
      }}
    >
      {hasPanel && <div id={panelId} className="status-panel" hidden={!expanded}>{children}</div>}
      <div className="status-row">
        {hasPanel ? (
          <button
            type="button"
            className="status-summary status-toggle"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={toggle}
          >
            {summary}
            {expanded
              ? <ChevronDown className="status-chevron" size={14} aria-hidden="true" />
              : <ChevronUp className="status-chevron" size={14} aria-hidden="true" />}
          </button>
        ) : <span className="status-summary">{summary}</span>}
        {actions && <span className="status-actions">{actions}</span>}
        {controller.total > 1 && <StatusStepper controller={controller} />}
        {dismiss && (
          <button type="button" className="status-icon-action" aria-label={dismiss.label} onClick={dismiss.onDismiss}>
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>,
    controller.host,
  );
}

export function StatusAction({
  emphasis = "secondary",
  className,
  ...props
}: React.ComponentPropsWithRef<"button"> & { emphasis?: "primary" | "secondary" | "quiet" }): React.JSX.Element {
  return (
    <button
      type="button"
      {...props}
      className={className ? `status-action ${className}` : "status-action"}
      data-emphasis={emphasis}
    />
  );
}
