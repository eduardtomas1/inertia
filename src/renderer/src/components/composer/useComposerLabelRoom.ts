import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

export const COMPOSER_LABEL_STEPS = ["mode", "access", "effort", "model", "branch", "model-icon", "rows"] as const;

export type ComposerLabelStep = (typeof COMPOSER_LABEL_STEPS)[number];

function overflows(toolbar: HTMLElement, rail: HTMLElement): boolean {
  const style = getComputedStyle(toolbar);
  const end = toolbar.getBoundingClientRect().right
    - (Number.parseFloat(style.borderRightWidth) || 0)
    - (Number.parseFloat(style.paddingRight) || 0);
  return rail.getBoundingClientRect().right > end + 0.5;
}

export function useComposerLabelRoom(
  railRef: RefObject<HTMLElement | null>,
  contents: string,
): ReadonlySet<ComposerLabelStep> {
  const [given, setGiven] = useState<ReadonlySet<ComposerLabelStep>>(new Set());
  const count = useRef(0);

  const measure = useCallback((): void => {
    const rail = railRef.current;
    const toolbar = rail?.parentElement;
    if (!rail || !toolbar?.isConnected || toolbar.getBoundingClientRect().width === 0) return;
    let next = 0;
    const apply = (): void => {
      toolbar.dataset.compact = COMPOSER_LABEL_STEPS.slice(0, next).join(" ");
    };
    toolbar.dataset.measuring = "";
    apply();
    while (next < COMPOSER_LABEL_STEPS.length && overflows(toolbar, rail)) {
      next += 1;
      apply();
    }
    delete toolbar.dataset.measuring;
    if (next === count.current) return;
    count.current = next;
    setGiven(new Set(COMPOSER_LABEL_STEPS.slice(0, next)));
  }, [railRef]);

  useLayoutEffect(measure, [contents, measure]);

  useLayoutEffect(() => {
    const rail = railRef.current;
    const toolbar = rail?.parentElement;
    if (!rail || !toolbar || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    for (const element of [toolbar, ...toolbar.children, ...rail.querySelectorAll(".model-chooser-anchor")]) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [measure, railRef]);

  return given;
}
