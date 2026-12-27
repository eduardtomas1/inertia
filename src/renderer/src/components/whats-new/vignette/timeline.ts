import { useEffect, useState } from "react";

import { useDocumentVisibility } from "../../../hooks/useDocumentPresence";
import { useMediaQuery } from "../../../hooks/useMediaQuery";

export interface VignetteTimeline<Scene extends string> {
  scenes: readonly (readonly [scene: Scene, holdMs: number])[];
  still: Scene;
}

export function useVignetteScene<Scene extends string>(
  timeline: VignetteTimeline<Scene>,
  playing: boolean,
): Scene {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const visible = useDocumentVisibility();
  const [index, setIndex] = useState(0);
  const running = playing && visible && !reducedMotion;
  const [scene, holdMs] = timeline.scenes[index]!;
  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => {
      setIndex((current) => (current + 1) % timeline.scenes.length);
    }, holdMs);
    return () => window.clearTimeout(timer);
  }, [holdMs, index, running, timeline]);
  return reducedMotion ? timeline.still : scene;
}
