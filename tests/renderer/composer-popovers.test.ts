import { describe, expect, it } from "vitest";

import {
  dismissibleMenuTransition,
  type DismissibleMenuAction,
} from "../../src/renderer/src/utils/dismissibleMenu";
import {
  calculateComposerPopoverPlacement,
  unscaledPopoverRect,
} from "../../src/renderer/src/utils/composerPopoverPlacement";

type Menu = "provider" | "reasoning" | "mode" | "access" | "action";

function transition(current: Menu | null, action: DismissibleMenuAction<Menu>): Menu | null {
  return dismissibleMenuTransition(current, action);
}

describe("Composer popover state", () => {
  it("dismisses an open menu on an outside pointer without requiring a selection", () => {
    expect(transition("provider", { type: "outside-pointer" })).toBeNull();
  });

  it("dismisses on Escape and selection", () => {
    expect(transition("reasoning", { type: "escape" })).toBeNull();
    expect(transition("access", { type: "selection" })).toBeNull();
  });

  it("keeps the menu open for inside pointer interactions", () => {
    expect(transition("provider", { type: "inside-pointer" })).toBe("provider");
  });

  it("switches directly between menus and toggles the active trigger", () => {
    expect(transition("provider", { type: "toggle", menu: "mode" })).toBe("mode");
    expect(transition("mode", { type: "toggle", menu: "mode" })).toBeNull();
  });

  it("flips and clamps top-level menus at all four split-pane edges", () => {
    const boundary = { top: 0, right: 500, bottom: 600, left: 0 };
    const popover = { width: 330, height: 200 };
    const placements = [
      calculateComposerPopoverPlacement({
        trigger: { top: 520, right: 52, bottom: 552, left: 20 },
        boundary,
        popover,
      }),
      calculateComposerPopoverPlacement({
        trigger: { top: 520, right: 492, bottom: 552, left: 460 },
        boundary,
        popover,
      }),
      calculateComposerPopoverPlacement({
        trigger: { top: 520, right: 540, bottom: 552, left: 508 },
        boundary: { ...boundary, right: 1_000, left: 500 },
        popover,
      }),
      calculateComposerPopoverPlacement({
        trigger: { top: 520, right: 980, bottom: 552, left: 948 },
        boundary: { ...boundary, right: 1_000, left: 500 },
        popover,
      }),
    ];

    expect(placements.map(({ horizontal }) => horizontal)).toEqual([
      "start",
      "end",
      "start",
      "end",
    ]);
    for (const [index, placement] of placements.entries()) {
      const activeBoundary = index < 2
        ? boundary
        : { ...boundary, right: 1_000, left: 500 };
      expect(placement.left).toBeGreaterThanOrEqual(activeBoundary.left + 8);
      expect(placement.left + popover.width)
        .toBeLessThanOrEqual(activeBoundary.right - 8);
      expect(placement.vertical).toBe("above");
    }
  });

  it.each([
    { edge: "left", trigger: { left: 56, right: 82 }, width: 340, expected: { left: 56, maxWidth: 256, horizontal: "start" } },
    { edge: "right", trigger: { left: 233, right: 293 }, width: 320, expected: { left: 8, maxWidth: 285, horizontal: "end" } },
    { edge: "left of the middle", trigger: { left: 113, right: 139 }, width: 340, expected: { left: 78, maxWidth: 234, horizontal: "clamped" } },
    { edge: "right of the middle", trigger: { left: 173, right: 199 }, width: 340, expected: { left: 8, maxWidth: 234, horizontal: "clamped" } },
  ])("narrows a menu before moving it off a trigger at the $edge of a narrow chat", ({ trigger, width, expected }) => {
    for (const offset of [0, 640]) {
      const placement = calculateComposerPopoverPlacement({
        trigger: { top: 480, bottom: 506, left: trigger.left + offset, right: trigger.right + offset },
        boundary: { top: 0, right: 320 + offset, bottom: 560, left: offset },
        popover: { width, height: 200 },
        minimumWidth: 234,
      });
      expect(placement).toMatchObject({ ...expected, left: expected.left + offset, vertical: "above" });
      expect(placement.left).toBeGreaterThanOrEqual(offset + 8);
      expect(placement.left + placement.maxWidth).toBeLessThanOrEqual(offset + 312);
    }
  });

  it("keeps a menu that fits at its own width and beside its trigger", () => {
    for (const [left, horizontal, start] of [[93, "start", 93], [515, "end", 221]] as const) {
      expect(calculateComposerPopoverPlacement({
        trigger: { top: 480, bottom: 506, left, right: left + 26 },
        boundary: { top: 0, right: 720, bottom: 560, left: 0 },
        popover: { width: 320, height: 200 },
        minimumWidth: 234,
      })).toMatchObject({ left: start, horizontal });
    }
  });

  it("flips below when needed and constrains tall menus to internal scrolling", () => {
    const boundary = { top: 0, right: 500, bottom: 400, left: 0 };
    const below = calculateComposerPopoverPlacement({
      trigger: { top: 40, right: 72, bottom: 72, left: 40 },
      boundary,
      popover: { width: 260, height: 200 },
    });
    expect(below).toMatchObject({ vertical: "below", top: 76 });

    const constrained = calculateComposerPopoverPlacement({
      trigger: { top: 300, right: 472, bottom: 332, left: 440 },
      boundary,
      popover: { width: 260, height: 500 },
    });
    expect(constrained).toMatchObject({
      vertical: "above",
      top: 8,
      maxHeight: 288,
    });
  });

  it("places popovers on whole pixels that stay inside a fractional boundary", () => {
    const boundary = { top: 81.2, right: 1_179.99, bottom: 640, left: 914.4 };
    const popover = { width: 249.6, height: 421.4 };
    const placement = calculateComposerPopoverPlacement({
      trigger: { top: 560.3, right: 1_160.7, bottom: 590.3, left: 1_130.7 },
      boundary,
      popover,
    });
    expect(Number.isInteger(placement.left)).toBe(true);
    expect(Number.isInteger(placement.top)).toBe(true);
    expect(placement.left).toBeGreaterThanOrEqual(boundary.left + 8);
    expect(placement.left + Math.min(popover.width, placement.maxWidth)).toBeLessThanOrEqual(boundary.right - 8);
    expect(placement.top).toBeGreaterThanOrEqual(boundary.top + 8);
    expect(placement.top + Math.min(popover.height, placement.maxHeight)).toBeLessThanOrEqual(boundary.bottom - 8);
  });

  it("keeps the trigger gap when a tall popover fills the space below a fractional trigger", () => {
    // Empty-thread centering can leave the trigger on a fractional edge. A
    // popover that needs all of the space below must not be clamped back
    // over the gap when its top edge is rounded to a whole pixel.
    for (const bottom of [487.625, 487.5, 487.375, 487]) {
      const trigger = { top: bottom - 30, right: 400, bottom, left: 240 };
      const placement = calculateComposerPopoverPlacement({
        trigger,
        boundary: { top: 48, right: 1_200, bottom: 920, left: 200 },
        popover: { width: 320, height: 900 },
        preferredVertical: "below",
      });
      const height = Math.min(900, placement.maxHeight);
      expect(placement.vertical).toBe("below");
      expect(Number.isInteger(placement.top)).toBe(true);
      expect(placement.top, `gap below ${bottom}`).toBeGreaterThanOrEqual(bottom + 3.5);
      expect(placement.top + height, `bottom edge below ${bottom}`).toBeLessThanOrEqual(912);
    }
  });

  it("measures a popover by its layout box while its entrance scale runs", () => {
    const layout = { left: 922, top: 89, width: 250, height: 420 };
    const scale = 0.98;
    const originX = layout.width / 2;
    const visualLeft = layout.left + originX * (1 - scale);
    expect(unscaledPopoverRect({
      rect: {
        top: layout.top,
        right: visualLeft + layout.width * scale,
        bottom: layout.top + layout.height * scale,
        left: visualLeft,
      },
      scaleX: scale,
      scaleY: scale,
      originX,
      originY: 0,
    })).toEqual({
      top: layout.top,
      right: layout.left + layout.width,
      bottom: layout.top + layout.height,
      left: layout.left,
    });
  });
});
