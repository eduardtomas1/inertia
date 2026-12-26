import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { failedDialog } from "../surfaceFailure";
import type { WatcherAttachHostProps } from "./WatcherAttachDialog";
import { loadWatcherAttachDialog } from "./watcherLoaders";

export function WatcherAttachHost(props: WatcherAttachHostProps): React.JSX.Element | null {
  const WatcherAttachPresence = useLoadedSurface(
    loadWatcherAttachDialog,
    props.target !== null,
    failedDialog("The watcher setup"),
  );
  return WatcherAttachPresence ? <WatcherAttachPresence {...props} /> : null;
}
