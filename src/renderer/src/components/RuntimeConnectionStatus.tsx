import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Unplug } from "lucide-react";

import type { InertiaConnection } from "../hooks/useInertiaConnection";
import { StatusAction, StatusItem, StatusSurface, StatusSurfaceProvider, useStatusSurfaceFrame } from "./status-surface/StatusSurface";
import { LoadingMark } from "./ui";

export const RUNTIME_RECONNECTING_NOTICE_DELAY_MS = 1_500;

type NoticeConnection = Pick<InertiaConnection, "status" | "snapshot" | "runtimeStopped" | "restartRuntime">;

interface RuntimeConnectionNotice {
  visible: boolean;
  status: InertiaConnection["status"];
  runtimeStopped: InertiaConnection["runtimeStopped"];
  restarting: boolean;
  restart: () => void;
  presented: boolean;
  present: (presenter: object, displayed: boolean | null) => void;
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
  const [restarting, setRestarting] = useState(false);
  const [presented, setPresented] = useState(false);
  const presenters = useRef(new Map<object, boolean>());
  const restartPending = useRef(false);
  useEffect(() => {
    if (!reconnecting) {
      setReconnectingNoticed(false);
      return;
    }
    const timer = window.setTimeout(() => setReconnectingNoticed(true), RUNTIME_RECONNECTING_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [reconnecting]);
  const restart = useCallback((): void => {
    if (restartPending.current) return;
    restartPending.current = true;
    setRestarting(true);
    void restartRuntime().finally(() => {
      restartPending.current = false;
      setRestarting(false);
    });
  }, [restartRuntime]);
  const present = useCallback((presenter: object, displayed: boolean | null): void => {
    if (displayed === null) presenters.current.delete(presenter);
    else presenters.current.set(presenter, displayed);
    setPresented([...presenters.current.values()].some(Boolean));
  }, []);
  const visible = status !== "online" && (runtimeStopped !== null || (reconnecting && reconnectingNoticed));
  const notice = useMemo<RuntimeConnectionNotice>(
    () => ({ visible, status, runtimeStopped, restarting, restart, presented, present }),
    [present, presented, restart, restarting, runtimeStopped, status, visible],
  );
  return <RuntimeConnectionContext.Provider value={notice}>{children}</RuntimeConnectionContext.Provider>;
}

function RuntimeConnectionItem({ notice }: { notice: RuntimeConnectionNotice }): React.JSX.Element {
  const { runtimeStopped, restarting, restart, status } = notice;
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
  if (!runtimeStopped.restartable) {
    return (
      <StatusItem
        id="runtime-connection"
        kind="connection"
        tone="danger"
        icon={<Unplug size={16} />}
        title="Local service unavailable"
        detail={runtimeStopped.message}
        defaultExpanded
        attributes={attributes}
      />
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
  const frame = useStatusSurfaceFrame();
  const visible = notice?.visible ?? false;
  const present = notice?.present;
  useLayoutEffect(() => {
    if (!visible || !present || !frame) return;
    const presenter = {};
    let rendered = true;
    const report = (): void => present(presenter, rendered && frame.closest("[inert]") === null);
    const rendering = new IntersectionObserver((entries) => {
      rendered = entries.at(-1)?.isIntersecting ?? rendered;
      report();
    });
    const interaction = new MutationObserver(report);
    rendering.observe(frame);
    interaction.observe(document.body, { attributes: true, attributeFilter: ["inert"], subtree: true });
    report();
    return () => {
      rendering.disconnect();
      interaction.disconnect();
      present(presenter, null);
    };
  }, [frame, present, visible]);
  return notice && visible ? <RuntimeConnectionItem notice={notice} /> : null;
}

export function RuntimeConnectionFallback(): React.JSX.Element | null {
  const notice = useContext(RuntimeConnectionContext);
  if (!notice?.visible || notice.presented) return null;
  return (
    <StatusSurfaceProvider scope="app">
      <RuntimeConnectionItem notice={notice} />
      <div className="status-surface-floating">
        <StatusSurface />
      </div>
    </StatusSurfaceProvider>
  );
}
