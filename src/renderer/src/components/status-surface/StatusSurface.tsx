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
  statusAnnouncements,
  statusKindIsRequest,
  statusPinHolds,
  stepStatusSurface,
  type StatusAnnouncement,
  type StatusEntry,
  type StatusKind,
  type StatusPin,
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
  announcements: Record<"polite" | "assertive", StatusAnnouncement[]>;
  position: number;
  total: number;
  step: (direction: 1 | -1) => void;
  reveal: (id: string) => boolean;
  settleFocus: () => void;
  isExpanded: (id: string, fallback: boolean) => boolean;
  setExpanded: (id: string, expanded: boolean) => void;
  answersWait: boolean;
  returnFocus: () => void;
  setReturnFocus: (returnFocus: (() => void) | null) => void;
}

interface SurfaceView {
  scope: string;
  pin: StatusPin | null;
  steppedId: string | null;
  expansion: ReadonlyMap<string, boolean>;
}

const StatusSurfaceContext = createContext<StatusSurfaceController | null>(null);

export const STATUS_AUTOFOCUS_ATTRIBUTE = "data-status-autofocus";
export const STATUS_ANSWER_WAIT_MS = 400;

const AVAILABLE = ":not([aria-disabled=\"true\"])";

export function focusStatusElement(target: HTMLElement | null | undefined): boolean {
  if (!target) return false;
  target.focus({ preventScroll: true });
  const body = target.closest<HTMLElement>(".status-panel-body");
  if (body) {
    const frame = body.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    if (box.top < frame.top) body.scrollTop -= frame.top - box.top;
    else if (box.bottom > frame.bottom) body.scrollTop += box.bottom - frame.bottom;
  }
  return document.activeElement === target;
}

function focusSafeTarget(host: HTMLElement | null): boolean {
  return focusStatusElement(
    host?.querySelector<HTMLElement>(`.status-panel:not([hidden]) [${STATUS_AUTOFOCUS_ATTRIBUTE}]`)
    ?? host?.querySelector<HTMLElement>(".status-toggle, .status-row button"),
  );
}

function focusRowTarget(host: HTMLElement | null): boolean {
  return focusStatusElement(
    host?.querySelector<HTMLElement>(`.status-actions button${AVAILABLE}`)
    ?? host?.querySelector<HTMLElement>(".status-toggle, .status-row button"),
  );
}

function focusToggle(host: HTMLElement | null): boolean {
  return focusStatusElement(host?.querySelector<HTMLElement>(".status-toggle"));
}

function useAnswerWait(requestKey: string | null): boolean {
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    if (requestKey === null) return;
    const timer = window.setTimeout(() => setReady(requestKey), STATUS_ANSWER_WAIT_MS);
    return () => {
      window.clearTimeout(timer);
      setReady(null);
    };
  }, [requestKey]);
  return ready !== requestKey;
}

function emptyView(scope: string): SurfaceView {
  return { scope, pin: null, steppedId: null, expansion: new Map() };
}

export function StatusSurfaceProvider({ scope, children }: { scope: string; children: ReactNode }): React.JSX.Element {
  const registry = useRef(new Map<string, StatusEntry>());
  const replaced = useRef(new Map<string, StatusEntry>());
  const arrivals = useRef(0);
  const shown = useRef<{ scope: string; id: string | null }>({ scope, id: null });
  const held = useRef<{ element: HTMLElement; itemId: string | null } | null>(null);
  const returnFocusRef = useRef<(() => void) | null>(null);
  const [version, bump] = useReducer((current: number) => current + 1, 0);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [stored, setStored] = useState<SurfaceView>(() => emptyView(scope));
  const fresh = useMemo(() => emptyView(scope), [scope]);
  const view = stored.scope === scope ? stored : fresh;

  const upsert = useCallback((entry: Omit<StatusEntry, "sequence">): void => {
    const present = registry.current.get(entry.id);
    if (present && present.kind === entry.kind && present.announcement === entry.announcement) return;
    const previous = present ?? replaced.current.get(entry.id);
    const sequence = previous?.kind === entry.kind ? previous.sequence : ++arrivals.current;
    registry.current.set(entry.id, { ...entry, sequence });
    bump();
  }, []);
  const remove = useCallback((id: string): void => {
    const entry = registry.current.get(id);
    if (!entry) return;
    registry.current.delete(id);
    replaced.current.set(id, entry);
    bump();
  }, []);

  const state = resolveStatusSurface({
    entries: registry.current.values(),
    previousActiveId: shown.current.scope === scope ? shown.current.id : null,
    pin: view.pin,
    focused: Boolean(host?.contains(document.activeElement)),
  });
  const active = state.ordered.find(({ id }) => id === state.activeId) ?? null;
  const spoken = JSON.stringify(statusAnnouncements({ entries: registry.current.values(), state, steppedId: view.steppedId }));
  const announcements = useMemo(() => JSON.parse(spoken) as Record<"polite" | "assertive", StatusAnnouncement[]>, [spoken]);
  const answersWait = useAnswerWait(host && active && statusKindIsRequest(active.kind) ? `${scope}\u0000${active.id}` : null);
  shown.current = { scope, id: state.activeId };
  const stateRef = useRef(state);
  stateRef.current = state;
  const hostRef = useRef(host);
  hostRef.current = host;

  const update = useCallback((change: (current: SurfaceView) => SurfaceView): void => {
    setStored((current) => {
      const base = current.scope === scope ? current : fresh;
      const next = change(base);
      return next === base ? current : next;
    });
  }, [fresh, scope]);

  const settleFocus = useCallback((): void => {
    const lost = held.current;
    if (!lost) return;
    const focused = document.activeElement;
    if (hostRef.current?.contains(focused)) return;
    held.current = null;
    const nowhere = !focused || focused === document.body || !focused.isConnected;
    if (!nowhere || lost.element.isConnected) return;
    const landed = lost.itemId === stateRef.current.activeId
      ? focusRowTarget(hostRef.current)
      : lost.itemId !== null && registry.current.has(lost.itemId) && focusToggle(hostRef.current);
    if (!landed) returnFocusRef.current?.();
  }, []);

  useLayoutEffect(() => {
    replaced.current.clear();
    const { ordered, activeId } = stateRef.current;
    const focused = Boolean(hostRef.current?.contains(document.activeElement));
    update((current) => {
      const pin = statusPinHolds(ordered, current.pin) || (focused && ordered.some(({ id }) => id === current.pin?.id))
        ? current.pin
        : null;
      const steppedId = current.steppedId === activeId ? current.steppedId : null;
      const departed = [...current.expansion.keys()].filter((id) => !registry.current.has(id));
      if (pin === current.pin && steppedId === current.steppedId && departed.length === 0) return current;
      const expansion = new Map(current.expansion);
      for (const id of departed) expansion.delete(id);
      return { ...current, pin, steppedId, expansion };
    });
    settleFocus();
  }, [version, view, host, settleFocus, update]);

  const step = useCallback((direction: 1 | -1): void => {
    const next = stepStatusSurface(stateRef.current, direction);
    if (next === null) return;
    const hadFocus = Boolean(hostRef.current?.contains(document.activeElement));
    held.current = null;
    flushSync(() => update((current) => ({ ...current, pin: { id: next, after: arrivals.current }, steppedId: next })));
    if (!hadFocus) return;
    focusStatusElement(hostRef.current?.querySelector<HTMLElement>(
      direction === 1 ? "[data-status-step=\"next\"]" : "[data-status-step=\"previous\"]",
    ));
  }, [update]);
  const setExpanded = useCallback((id: string, expanded: boolean): void => {
    update((current) => current.expansion.get(id) === expanded
      ? current
      : { ...current, expansion: new Map(current.expansion).set(id, expanded) });
  }, [update]);
  const reveal = useCallback((id: string): boolean => {
    if (!registry.current.has(id)) return false;
    flushSync(() => update((current) => ({
      ...current,
      pin: { id, after: arrivals.current },
      expansion: new Map(current.expansion).set(id, true),
    })));
    return focusSafeTarget(hostRef.current);
  }, [update]);
  const isExpanded = useCallback(
    (id: string, fallback: boolean): boolean => view.expansion.get(id) ?? fallback,
    [view.expansion],
  );
  const returnFocus = useCallback((): void => returnFocusRef.current?.(), []);
  const setReturnFocus = useCallback((next: (() => void) | null): void => {
    returnFocusRef.current = next;
  }, []);
  useEffect(() => {
    if (!host) return;
    const hold = (event: FocusEvent): void => {
      if (event.target instanceof HTMLElement) held.current = { element: event.target, itemId: stateRef.current.activeId };
    };
    const leave = (event: FocusEvent): void => {
      if (event.relatedTarget instanceof Node && host.contains(event.relatedTarget)) return;
      if (host.contains(document.activeElement)) return;
      bump();
    };
    host.addEventListener("focusin", hold);
    host.addEventListener("focusout", leave);
    return () => {
      held.current = null;
      host.removeEventListener("focusin", hold);
      host.removeEventListener("focusout", leave);
    };
  }, [host]);

  const controller = useMemo<StatusSurfaceController>(() => ({
    upsert,
    remove,
    host,
    setHost,
    activeId: state.activeId,
    activeKind: active?.kind ?? null,
    announcements,
    position: state.position,
    total: state.total,
    step,
    reveal,
    settleFocus,
    isExpanded,
    setExpanded,
    answersWait,
    returnFocus,
    setReturnFocus,
  }), [active?.kind, announcements, answersWait, host, isExpanded, remove, returnFocus, reveal, setExpanded, setReturnFocus, settleFocus, state.activeId, state.position, state.total, step, upsert]);

  return <StatusSurfaceContext.Provider value={controller}>{children}</StatusSurfaceContext.Provider>;
}

function useStatusSurface(): StatusSurfaceController {
  const controller = useContext(StatusSurfaceContext);
  if (!controller) throw new Error("A status item needs a status surface around it.");
  return controller;
}

export function StatusSurfaceBoundary({ scope, children }: { scope: string; children: ReactNode }): React.JSX.Element {
  return useContext(StatusSurfaceContext)
    ? <>{children}</>
    : <StatusSurfaceProvider scope={scope}>{children}</StatusSurfaceProvider>;
}

export function useStatusAnswersWait(): boolean {
  return useStatusSurface().answersWait;
}

export function useStatusReveal(): (id: string) => boolean {
  const controller = useContext(StatusSurfaceContext);
  return useCallback((id: string) => controller?.reveal(id) ?? false, [controller]);
}

export function useStatusSurfaceFrame(): HTMLElement | null {
  return useContext(StatusSurfaceContext)?.host?.parentElement ?? null;
}

export function StatusSurface({ onReturnFocus }: { onReturnFocus?: () => void }): React.JSX.Element {
  const controller = useStatusSurface();
  const { setReturnFocus } = controller;
  useEffect(() => {
    setReturnFocus(onReturnFocus ?? null);
    return () => setReturnFocus(null);
  }, [onReturnFocus, setReturnFocus]);
  return (
    <div
      className="status-surface"
      role={controller.activeKind ? "region" : undefined}
      aria-label={controller.activeKind ? "Status" : undefined}
      data-status-surface=""
      data-status-active={controller.activeKind ?? undefined}
    >
      {(["polite", "assertive"] as const).map((politeness) => (
        <div key={politeness} className="visually-hidden" aria-live={politeness} aria-relevant="additions text">
          {controller.announcements[politeness].map(({ key, text }) => <p key={key} aria-atomic="true">{text}</p>)}
        </div>
      ))}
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
  footer?: ReactNode;
  defaultExpanded?: boolean;
  expandOn?: string | null;
  busy?: boolean;
  onKeyDown?: (event: React.KeyboardEvent<HTMLElement>, expanded: boolean) => void;
  attributes?: Readonly<Record<`data-${string}`, string | undefined>>;
}

function present(content: ReactNode): boolean {
  return content !== undefined && content !== null && content !== false;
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
  footer,
  defaultExpanded = false,
  expandOn = null,
  busy = false,
  onKeyDown,
  attributes,
}: StatusItemProps): React.JSX.Element | null {
  const controller = useStatusSurface();
  const baseId = useId();
  const itemRef = useRef<HTMLDivElement>(null);
  const spoken = announcement ?? (typeof detail === "string" ? `${title}. ${detail}` : title);
  const { upsert, remove, settleFocus, setExpanded } = controller;
  useLayoutEffect(() => {
    upsert({ id, kind, announcement: spoken });
  }, [id, kind, spoken, upsert]);
  useLayoutEffect(() => () => remove(id), [id, remove]);
  useLayoutEffect(() => {
    if (expandOn !== null) setExpanded(id, true);
  }, [expandOn, id, setExpanded]);
  useLayoutEffect(() => {
    settleFocus();
  });

  if (controller.activeId !== id || !controller.host) return null;
  const body = present(children)
    ? children
    : typeof detail === "string" && detail.trim() !== ""
      ? <p className="status-panel-text">{detail}</p>
      : null;
  const hasPanel = body !== null || present(footer);
  const expanded = hasPanel && controller.isExpanded(id, defaultExpanded);
  const panelId = `${baseId}-panel`;
  const titleId = `${baseId}-title`;
  const toggle = (): void => {
    const next = !expanded;
    flushSync(() => setExpanded(id, next));
    if (next) focusStatusElement(itemRef.current?.querySelector<HTMLElement>(`.status-panel [${STATUS_AUTOFOCUS_ATTRIBUTE}]`));
  };
  const summary = (
    <>
      <span className="status-icon" aria-hidden="true">{icon}</span>
      <span id={titleId} className="status-title">{title}</span>
      {present(detail) && !expanded && <span className="status-detail">{detail}</span>}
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
        if (event.nativeEvent.isComposing) return;
        onKeyDown?.(event, expanded);
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (!expanded) {
          controller.returnFocus();
          return;
        }
        flushSync(() => setExpanded(id, false));
        focusStatusElement(itemRef.current?.querySelector<HTMLElement>(".status-toggle"));
      }}
    >
      {hasPanel && (
        <div id={panelId} className="status-panel" hidden={!expanded}>
          {body !== null && <div className="status-panel-body">{body}</div>}
          {(present(footer) || (expanded && actions)) && (
            <div className="status-panel-footer">
              {expanded && actions ? <div className="status-actions">{actions}{footer}</div> : footer}
            </div>
          )}
        </div>
      )}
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
        {actions && !expanded && <span className="status-actions">{actions}</span>}
        {(controller.total > 1 || dismiss) && (
          <span className="status-trail">
            {controller.total > 1 && <StatusStepper controller={controller} />}
            {dismiss && (
              <button type="button" className="status-icon-action" aria-label={dismiss.label} onClick={dismiss.onDismiss}>
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </span>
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
}: Omit<React.ComponentPropsWithRef<"button">, "disabled"> & { emphasis?: "primary" | "secondary" | "quiet" }): React.JSX.Element {
  return (
    <button
      type="button"
      {...props}
      className={className ? `status-action ${className}` : "status-action"}
      data-emphasis={emphasis}
    />
  );
}
