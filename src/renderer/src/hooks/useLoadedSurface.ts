import { useEffect, useState, type ComponentType } from "react";

import type { SurfaceFailure } from "../components/surfaceFailure";
import type { SurfaceLoader } from "../utils/surfaceLoader";

/**
 * React.lazy still suspends on its first render when a shared import promise
 * has already settled. Reading the cached module synchronously keeps intent
 * and idle prefetches meaningful while preserving an on-demand fallback when
 * a chunk genuinely is not ready yet.
 */
export function useLoadedSurface<Props>(
  loader: SurfaceLoader<{ default: ComponentType<Props> }>,
  enabled: boolean,
  failure: SurfaceFailure<Props>,
): ComponentType<Props> | null {
  const [, setRevision] = useState(0);
  const [failedLoader, setFailedLoader] = useState<{ loader: unknown } | null>(null);
  const [Failed] = useState<ComponentType<Props>>(() => (props: Props) => failure(props, () => setFailedLoader(null)));
  const loaded = loader.peek()?.default ?? null;
  const failed = enabled && failedLoader?.loader === loader;
  useEffect(() => {
    if (!enabled) setFailedLoader(null);
    if (!enabled || loaded || failed) return;
    let current = true;
    void loader().then(
      () => {
        if (current) setRevision((revision) => revision + 1);
      },
      () => {
        if (current) setFailedLoader({ loader });
      },
    );
    return () => {
      current = false;
    };
  }, [enabled, failed, loaded, loader]);
  return loaded ?? (failed ? Failed : null);
}
