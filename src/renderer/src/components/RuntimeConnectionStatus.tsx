import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Unplug } from "lucide-react";

import type { InertiaConnection } from "../hooks/useInertiaConnection";
import { StatusAction, StatusItem, StatusSurface, StatusSurfaceProvider } from "./status-surface/StatusSurface";
import { LoadingMark } from "./ui";

export const RUNTIME_RECONNECTING_NOTICE_DELAY_MS = 1_500;

type NoticeConnection = Pick<InertiaConnection, "status" | "snapshot" | "runtimeStopped" | "restartRuntime">;

interface ConnectionPresenters {
  displayed: Set<() => boolean>;
  listeners: Set<() => void>;
}

interface RuntimeConnectionNotice {
  visible: boolean;
  status: InertiaConnection["status"];
  runtimeStopped: InertiaConnection["runtimeStopped"];
  restartRuntime: InertiaConnection["restartRuntime"];
  presenters: ConnectionPresenters;
}

function presentersChanged(presenters: ConnectionPresenters): void {
  for (const listener of presenters.listeners) listener();
}

const RuntimeConnectionContext = createContext<RuntimeConnectionNotice | null>(null);

export function connectionToastError(
  connection: Pick<InertiaConnection, "status" | "snapshot" | "runtimeStopped" | "error">,
): string | null {
  const { status, snapshot, runtimeStopped, error } = connection;
  if (runtimeStopped) return error === runtimeStopped.message ? null : error;
  return snapshot !== null && status !== "online" ? null : error;
}

export function RuntimeConnectionProvider({
  connection,
  children,
}: {
  connection: NoticeConnection;
  children: ReactNode;
}): React.JSX.Element {
  const { status, snapshot, runtimeStopped, restartRuntime } = connection;
  const reconnecting = runtimeStopped === null && status !== "online" && snapshot !== null;
  const [reconnectingNoticed, setReconnectingNoticed] = useState(false);
  const [presenters] = useState<ConnectionPresenters>(() => ({ displayed: new Set(), listeners: new Set() }));
  useEffect(() => {
    if (!reconnecting) {
      setReconnectingNoticed(false);
      return;
    }
    const timer = window.setTimeout(() => setReconnectingNoticed(true), RUNTIME_RECONNECTING_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [reconnecting]);
  const visible = status !== "online" && (runtimeStopped !== null || (reconnecting && reconnectingNoticed));
  const notice = useMemo<RuntimeConnectionNotice>(
    () => ({ visible, status, runtimeStopped, restartRuntime, presenters }),
    [presenters, restartRuntime, runtimeStopped, status, visible],
  );
  return <RuntimeConnectionContext.Provider value={notice}>{children}</RuntimeConnectionContext.Provider>;
}

function RuntimeConnectionItem({ notice }: { notice: RuntimeConnectionNotice }): React.JSX.Element {
  const { runtimeStopped, restartRuntime, status } = notice;
  const [restarting, setRestarting] = useState(false);
  const attributes = { "data-connection-status": status } as const;
  if (!runtimeStopped) {
    return (
      <StatusItem
        id="runtime-connection"
        kind="connection"
        icon={<LoadingMark size={14} aria-hidden="true" />}
        title="Reconnecting to the local service"
        busy
        attributes={attributes}
      />
    );
  }
  const restart = (): void => {
    if (restarting) return;
    setRestarting(true);
    void restartRuntime().finally(() => setRestarting(false));
  };
  if (!runtimeStopped.restartable) {
    return (
      <StatusItem
        id="runtime-connection"
        kind="connection"
        tone="danger"
        icon={<Unplug size={16} />}
        title="Local service unavailable"
        announcement={`Local service unavailable. ${runtimeStopped.message}`}
        defaultExpanded
        attributes={attributes}
      >
        <p className="status-panel-text">{runtimeStopped.message}</p>
      </StatusItem>
    );
  }
  return (
    <StatusItem
      id="runtime-connection"
      kind="connection"
      tone="danger"
      icon={<Unplug size={16} />}
      title="The local service stopped"
      busy={restarting}
      attributes={attributes}
      actions={(
        <StatusAction emphasis="primary" aria-disabled={restarting || undefined} onClick={restart}>
          {restarting ? "Restarting…" : "Restart"}
        </StatusAction>
      )}
    />
  );
}

export function RuntimeConnectionStatus(): React.JSX.Element | null {
  const notice = useContext(RuntimeConnectionContext);
  const marker = useRef<HTMLSpanElement>(null);
  const presenters = notice?.presenters;
  useLayoutEffect(() => {
    if (!presenters) return;
    const displayed = (): boolean => {
      const element = marker.current;
      return Boolean(element?.isConnected)
        && element!.closest("[inert], [hidden]") === null
        && (element!.checkVisibility?.() ?? true);
    };
    presenters.displayed.add(displayed);
    presentersChanged(presenters);
    return () => {
      presenters.displayed.delete(displayed);
      presentersChanged(presenters);
    };
  }, [presenters]);
  if (!notice) return null;
  return (
    <>
      <span ref={marker} aria-hidden="true" data-connection-presenter="" />
      {notice.visible && <RuntimeConnectionItem notice={notice} />}
    </>
  );
}

export function RuntimeConnectionFallback(): React.JSX.Element | null {
  const notice = useContext(RuntimeConnectionContext);
  const [presented, setPresented] = useState(true);
  useLayoutEffect(() => {
    if (!notice?.visible) return;
    const { displayed, listeners } = notice.presenters;
    const sync = (): void => setPresented([...displayed].some((isDisplayed) => isDisplayed()));
    sync();
    listeners.add(sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { attributes: true, attributeFilter: ["hidden", "inert"], subtree: true });
    return () => {
      listeners.delete(sync);
      observer.disconnect();
    };
  }, [notice]);
  if (!notice?.visible || presented) return null;
  return (
    <StatusSurfaceProvider scope="app">
      <RuntimeConnectionItem notice={notice} />
      <div className="status-surface-floating">
        <StatusSurface />
      </div>
    </StatusSurfaceProvider>
  );
}
