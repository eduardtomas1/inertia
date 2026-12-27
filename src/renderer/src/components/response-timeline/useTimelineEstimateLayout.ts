import { useEffect, useRef, useState, type RefObject } from "react";
import type { InterfaceScale, ResponseDensity } from "@shared/contracts";

import { INTERFACE_SCALE_WILL_CHANGE_EVENT } from "../../utils/interfaceScale";
import type { TranscriptEstimateLayout } from "../../utils/transcriptPosition";

function currentInterfaceScale(): InterfaceScale {
  if (typeof document === "undefined") return "default";
  const value = document.documentElement.dataset.interfaceScale;
  return value === "compact"
    || value === "comfortable"
    || value === "large"
    ? value
    : "default";
}

function currentResponseDensity(root: HTMLElement | null | undefined): ResponseDensity {
  const workspace = root?.closest<HTMLElement>(".chat-workspace");
  if (workspace?.classList.contains("response-density-compact")) return "compact";
  if (workspace?.classList.contains("response-density-comfortable")) return "comfortable";
  return "default";
}

const DEFAULT_TIMELINE_ESTIMATE_LAYOUT: TranscriptEstimateLayout = {
  availableWidth: 880,
  interfaceScale: "default",
  responseDensity: "default",
};
const TIMELINE_WIDTH_ESTIMATE_BUCKET = 16;

export function useTimelineEstimateLayout(
  timelineElementRef: RefObject<HTMLDivElement | null> | undefined,
  conversationId: string,
  onBeforeLayoutChange: () => void,
  rememberedLayout: TranscriptEstimateLayout = DEFAULT_TIMELINE_ESTIMATE_LAYOUT,
): TranscriptEstimateLayout {
  const [layout, setLayout] = useState(rememberedLayout);
  const measuredLayoutRef = useRef(rememberedLayout);
  useEffect(() => {
    // The timeline element is owned by the parent ChatWorkspace. React runs
    // child layout effects before attaching an ancestor host ref on mount, so
    // registering from a layout effect can permanently miss this element.
    // Passive effects run after every host ref has been attached.
    const timelineElement = timelineElementRef?.current;
    if (!timelineElement) return;
    const workspace = timelineElement.closest<HTMLElement>(".chat-workspace");
    let initialMeasurement = true;
    const measure = (): void => {
      const lastLayout = measuredLayoutRef.current;
      const next = {
        availableWidth: Math.max(
          320,
          Math.round(
            timelineElement.clientWidth / TIMELINE_WIDTH_ESTIMATE_BUCKET,
          ) * TIMELINE_WIDTH_ESTIMATE_BUCKET,
        ),
        interfaceScale: currentInterfaceScale(),
        responseDensity: currentResponseDensity(timelineElement),
      };
      if (
        lastLayout.availableWidth === next.availableWidth
        && lastLayout.interfaceScale === next.interfaceScale
        && lastLayout.responseDensity === next.responseDensity
      ) return;
      // A new conversation owns its initial scroll position; never restore
      // an anchor from the pane's preceding conversation while measuring it.
      if (!initialMeasurement) onBeforeLayoutChange();
      measuredLayoutRef.current = next;
      setLayout(next);
    };
    measure();
    initialMeasurement = false;
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(measure);
    resizeObserver?.observe(timelineElement);
    const mutationObserver = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(measure);
    window.addEventListener(
      INTERFACE_SCALE_WILL_CHANGE_EVENT,
      onBeforeLayoutChange,
    );
    mutationObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-interface-scale"],
    });
    if (workspace) {
      mutationObserver?.observe(workspace, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener(
        INTERFACE_SCALE_WILL_CHANGE_EVENT,
        onBeforeLayoutChange,
      );
    };
  }, [conversationId, onBeforeLayoutChange, timelineElementRef]);
  return layout;
}
