import { useLayoutEffect, type RefObject } from "react";
import { useDocumentActivity } from "./useDocumentPresence";

interface SidebarIndexMotionOptions {
  containerRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  layoutKey: string;
}

let runtimePromise: Promise<typeof import("../utils/sidebarIndexMotionRuntime")> | null = null;

/** Loads the optional FLIP runtime only for users who allow index motion. */
export function useSidebarIndexMotion({
  containerRef,
  enabled,
  layoutKey,
}: SidebarIndexMotionOptions): void {
  const documentActive = useDocumentActivity();
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!enabled || !documentActive) {
      void runtimePromise?.then(
        (runtime) => runtime.cancelSidebarIndexMotion(container),
        () => undefined,
      );
      return;
    }
    runtimePromise ??= import("../utils/sidebarIndexMotionRuntime");
    const identities = new Set(layoutKey.split("\0").slice(1));
    void runtimePromise.then((runtime) => {
      if (container.isConnected) runtime.updateSidebarIndexMotion(container, identities);
    }, () => undefined);
  }, [containerRef, documentActive, enabled, layoutKey]);
}
