import { act } from "@testing-library/react";
import { vi } from "vitest";

import type { ComposerLabelStep } from "../../src/renderer/src/components/composer/useComposerLabelRoom";

export const SIMULATED_FOOTER_WIDTH = 540;
export const SIMULATED_TOOLS_WIDTH = 60;
export const SIMULATED_TOGGLE_WIDTH = 30;
export const SIMULATED_LABEL_WIDTHS: Readonly<Record<ComposerLabelStep, number>> = {
  mode: 40,
  access: 70,
  effort: 60,
  model: 50,
  branch: 30,
  "model-icon": 40,
};

function rect(right: number): DOMRect {
  return { x: 0, y: 0, left: 0, top: 0, right, bottom: 30, width: right, height: 30, toJSON: () => ({}) } as DOMRect;
}

function footerWidth(toolbar: HTMLElement): number {
  const steps = (toolbar.dataset.compact ?? "").split(" ").filter(Boolean) as ComposerLabelStep[];
  const open = toolbar.querySelector(".composer-more-tools:not([hidden])") ? SIMULATED_TOOLS_WIDTH : 0;
  return steps.reduce(
    (width, step) => width - SIMULATED_LABEL_WIDTHS[step],
    SIMULATED_FOOTER_WIDTH + (toolbar.dataset.rows === undefined ? open : -SIMULATED_TOGGLE_WIDTH),
  );
}

export interface SimulatedComposerLayout {
  setAvailableWidth: (width: number) => void;
  restore: () => void;
}

export function compactSteps(container: ParentNode = document): string[] {
  const toolbar = container.querySelector<HTMLElement>(".composer-toolbar")!;
  return (toolbar.dataset.compact ?? "").split(" ").filter(Boolean);
}

export function simulateComposerLayout(initialWidth: number): SimulatedComposerLayout {
  let available = initialWidth;
  const resizeCallbacks = new Set<ResizeObserverCallback>();
  class SimulatedResizeObserver {
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      resizeCallbacks.add(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {
      resizeCallbacks.delete(this.callback);
    }
  }
  vi.stubGlobal("ResizeObserver", SimulatedResizeObserver);
  const bounds = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("composer-toolbar")) return rect(available);
    const toolbar = this.matches(".composer-primary-rail, .composer-tools-rail") ? this.closest<HTMLElement>(".composer-toolbar") : null;
    return rect(toolbar ? footerWidth(toolbar) : 0);
  });
  return {
    setAvailableWidth: (width) => {
      available = width;
      act(() => {
        for (const callback of resizeCallbacks) callback([], {} as ResizeObserver);
      });
    },
    restore: () => {
      bounds.mockRestore();
      vi.unstubAllGlobals();
    },
  };
}
