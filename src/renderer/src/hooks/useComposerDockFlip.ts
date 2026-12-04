import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

export const COMPOSER_DOCK_FLIP_MS = 320;
export const COMPOSER_DOCK_FLIP_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useComposerDockFlip(
  region: RefObject<HTMLElement | null>,
  centred: boolean,
  scope: string,
): () => void {
  const captured = useRef<{ scope: string; top: number } | null>(null);
  const animation = useRef<Animation | null>(null);
  const centredRef = useRef(centred);
  const scopeRef = useRef(scope);
  useLayoutEffect(() => {
    centredRef.current = centred;
    scopeRef.current = scope;
  });

  const capture = useCallback((): void => {
    const element = region.current;
    captured.current = element && centredRef.current
      ? { scope: scopeRef.current, top: element.getBoundingClientRect().top }
      : null;
  }, [region]);

  useLayoutEffect(() => {
    const element = region.current;
    const before = captured.current;
    if (centred || !element || !before) return;
    captured.current = null;
    if (before.scope !== scope || prefersReducedMotion() || typeof element.animate !== "function") return;
    const delta = before.top - element.getBoundingClientRect().top;
    if (Math.abs(delta) < 1) return;
    animation.current?.cancel();
    const glide = element.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
      { duration: COMPOSER_DOCK_FLIP_MS, easing: COMPOSER_DOCK_FLIP_EASING },
    );
    animation.current = glide;
    element.dataset.composerGliding = "true";
    const settle = (): void => {
      if (animation.current !== glide) return;
      animation.current = null;
      delete element.dataset.composerGliding;
    };
    glide.addEventListener("finish", settle);
    glide.addEventListener("cancel", settle);
  }, [centred, region, scope]);

  useLayoutEffect(() => () => {
    captured.current = null;
    animation.current?.cancel();
  }, [scope]);

  return capture;
}
