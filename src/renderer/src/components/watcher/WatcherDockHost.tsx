import { useCallback, useRef, useSyncExternalStore } from "react";

import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { subscribeWatcherDock, useWatcherDock, watcherDockFocusToken } from "../../hooks/useWatcherDock";
import type { WatcherDockProps } from "./WatcherDock";
import { WatcherDockHandle } from "./WatcherDockHandle";
import { useWatcherSurface } from "./watcherContext";
import { SurfaceBoundary } from "../SurfaceBoundary";
import { failedToBoundary } from "../surfaceFailure";
import { loadWatcherDock } from "./watcherLoaders";

export function WatcherDockHost({ watchedId }: { watchedId: string | null }): React.JSX.Element | null {
  const surface = useWatcherSurface();
  const link = watchedId && surface?.surface === "main"
    ? surface.links.byWatched.get(watchedId) ?? null
    : null;
  const dock = useWatcherDock(link ? watchedId : null);
  const readFocusToken = useCallback(() => watchedId ? watcherDockFocusToken(watchedId) : 0, [watchedId]);
  const focusToken = useSyncExternalStore(subscribeWatcherDock, readFocusToken, readFocusToken);
  const activatedRef = useRef<string | null>(null);
  if (link && dock.open) activatedRef.current = watchedId;
  const activated = link !== null && activatedRef.current === watchedId;
  if (!surface || !link || !watchedId) return null;
  const watcher = surface.conversations.find(({ id }) => id === link.watcherConversationId);
  const handle = (controlsDock: boolean): React.JSX.Element => (
    <WatcherDockHandle
      watchedId={watchedId}
      link={link}
      providerId={watcher?.providerId ?? surface.archivedConversations?.get(link.watcherConversationId)?.providerId}
      dock={dock}
      controlsDock={controlsDock}
    />
  );
  return (
    <>
      {!dock.open && handle(activated)}
      {activated && (
        <SurfaceBoundary
          key={watchedId}
          failure={() => dock.open ? handle(false) : null}
          resetKey={`${dock.motion}:${focusToken}`}
        >
          <LoadedWatcherDock watchedId={watchedId} link={link} surface={surface} dock={dock} />
        </SurfaceBoundary>
      )}
    </>
  );
}

function LoadedWatcherDock(props: WatcherDockProps): React.JSX.Element | null {
  const WatcherDock = useLoadedSurface(loadWatcherDock, true, failedToBoundary);
  return WatcherDock ? <WatcherDock {...props} /> : null;
}
