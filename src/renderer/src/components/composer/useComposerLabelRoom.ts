import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

export const COMPOSER_LABEL_STEPS = ["mode", "access", "effort", "model", "branch", "model-icon"] as const;

const LAYOUT_ROUNDING = 1 / 32;

export type ComposerLabelStep = (typeof COMPOSER_LABEL_STEPS)[number];

function overflows(toolbar: HTMLElement): boolean {
  const style = getComputedStyle(toolbar);
  const end = toolbar.getBoundingClientRect().right
    - (Number.parseFloat(style.borderRightWidth) || 0)
    - (Number.parseFloat(style.paddingRight) || 0);
  const last = toolbar.dataset.rows === undefined
    ? toolbar.lastElementChild
    : toolbar.querySelector(".composer-primary-rail");
  return last!.getBoundingClientRect().right > end + LAYOUT_ROUNDING;
}

function stepsForOneRow(toolbar: HTMLElement): number {
  for (let count = 0; count <= COMPOSER_LABEL_STEPS.length; count += 1) {
    toolbar.dataset.compact = COMPOSER_LABEL_STEPS.slice(0, count).join(" ");
    if (!overflows(toolbar)) return count;
  }
  return -1;
}

export function useComposerLabelRoom(
  toolbarRef: RefObject<HTMLElement | null>,
  contents: string,
): ReadonlySet<ComposerLabelStep> {
  const [given, setGiven] = useState<ReadonlySet<ComposerLabelStep>>(new Set());
  const current = useRef(0);

  const measure = useCallback((): void => {
    const toolbar = toolbarRef.current;
    if (!toolbar?.isConnected || toolbar.getBoundingClientRect().width === 0) return;
    delete toolbar.dataset.rows;
    toolbar.dataset.measuring = "";
    let count = stepsForOneRow(toolbar);
    if (count < 0) {
      toolbar.dataset.rows = "";
      count = stepsForOneRow(toolbar);
    }
    if (count < 0) count = COMPOSER_LABEL_STEPS.length;
    delete toolbar.dataset.measuring;
    if (count === current.current) return;
    current.current = count;
    setGiven(new Set(COMPOSER_LABEL_STEPS.slice(0, count)));
  }, [toolbarRef]);

  useLayoutEffect(() => {
    measure();
    const toolbar = toolbarRef.current;
    if (!toolbar || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    for (const element of [toolbar, ...toolbar.children, ...toolbar.querySelectorAll(".model-chooser-anchor")]) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [contents, measure, toolbarRef]);

  return given;
}
