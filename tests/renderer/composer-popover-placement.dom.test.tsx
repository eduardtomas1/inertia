import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  useComposerMenus,
} from "../../src/renderer/src/components/composer/useComposerMenus";
import {
  focusComposerPopoverEdge,
  observeComposerPopover,
  positionComposerPopover,
} from "../../src/renderer/src/utils/composerPopoverPlacement";

const styles = readFileSync(
  resolve("src/renderer/src/styles.css"),
  "utf8",
).replace(/\r\n?/gu, "\n");
const visibilityRulesStart = styles.indexOf(".composer .popover-anchor\n  >");
const visibilityRulesEnd = styles.indexOf(
  "\n\n.action-popover",
  visibilityRulesStart,
);
const visibilityRules = styles.slice(
  visibilityRulesStart,
  visibilityRulesEnd,
);

function rect({
  top,
  right,
  bottom,
  left,
}: {
  top: number;
  right: number;
  bottom: number;
  left: number;
}): DOMRect {
  return {
    top,
    right,
    bottom,
    left,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("composer popover DOM placement", () => {
  it.each([
    { top: 240, vertical: "below" },
    { top: 560, vertical: "above" },
  ] as const)("honors downward preference with upward fallback at trigger top $top", ({ top, vertical }) => {
    document.body.innerHTML = `<div class="chat-workspace"><button>Model</button><div id="chooser"></div></div>`;
    const workspace = document.querySelector<HTMLElement>(".chat-workspace")!;
    const trigger = document.querySelector<HTMLButtonElement>("button")!;
    const popover = document.getElementById("chooser")!;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(800);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(640);
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue(rect({ top: 64, left: 0, right: 800, bottom: 640 }));
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect({ top, left: 200, right: 360, bottom: top + 32 }));
    vi.spyOn(popover, "getBoundingClientRect").mockReturnValue(rect({ top: 0, left: 0, right: 320, bottom: 160 }));
    Object.defineProperties(popover, {
      clientHeight: { configurable: true, value: 160 },
      scrollHeight: { configurable: true, value: 160 },
    });

    // Existing composer menus keep their default preference.
    expect(positionComposerPopover(trigger, popover).vertical).toBe("above");
    const placement = positionComposerPopover(trigger, popover, "below");
    expect(placement.vertical).toBe(vertical);
    expect(popover.dataset.popoverVertical).toBe(vertical);
    if (vertical === "below") expect(placement.top).toBeGreaterThan(top + 32);
    else expect(placement.top + 160).toBeLessThan(top);
  });

  it("preserves an item focused while initial menu placement is pending", () => {
    document.body.innerHTML = `<div class="composer">
      <button id="trigger">More options</button>
      <div id="menu"><button>Reasoning</button><button>Response speed</button></div>
    </div>`;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const menu = document.getElementById("menu")!;
    const speed = menu.querySelectorAll("button")[1]!;
    document.getElementById("trigger")!.focus();
    focusComposerPopoverEdge("menu", "first");
    frames.shift()!(0);
    menu.dataset.composerPopoverPositioned = "true";
    speed.focus();
    frames.shift()!(16);
    expect(document.activeElement).toBe(speed);
  });

  it.each(["first", "last"] as const)("still focuses the %s edge from its trigger", (edge) => {
    document.body.innerHTML = `<div class="composer">
      <button id="trigger">More options</button>
      <div id="menu" data-composer-popover-positioned="true">
        <button>Reasoning</button><button>Response speed</button>
      </div>
    </div>`;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    document.getElementById("trigger")!.focus();
    focusComposerPopoverEdge("menu", edge);
    frames.shift()!(0);
    expect(document.activeElement).toBe(document.querySelectorAll("#menu button")[edge === "first" ? 0 : 1]);
  });

  it("preserves focus already moved into a sibling submenu", () => {
    document.body.innerHTML = `<div class="composer">
      <button id="trigger">More options</button>
      <div class="composer-more-layer" data-composer-popover-positioned="true">
        <div id="menu"><button>Reasoning</button><button>Response speed</button></div>
        <div data-more-submenu><button id="fast">Fast</button></div>
      </div>
    </div>`;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    document.getElementById("trigger")!.focus();
    focusComposerPopoverEdge("menu", "first");
    const fast = document.getElementById("fast")!;
    fast.focus();
    frames.shift()!(0);
    expect(document.activeElement).toBe(fast);
  });

  it("keeps only outer composer surfaces hidden until placement completes", () => {
    expect(visibilityRulesStart).toBeGreaterThanOrEqual(0);
    expect(visibilityRulesEnd).toBeGreaterThan(visibilityRulesStart);
    const style = document.createElement("style");
    style.textContent = visibilityRules;
    document.head.append(style);
    document.body.innerHTML = `
      <div class="composer">
        <div class="popover-anchor">
          <div class="composer-popover prompt-stash-popover"></div>
          <div class="composer-more-layer">
            <div class="composer-popover composer-more-popover"></div>
            <div class="composer-popover composer-more-submenu"></div>
          </div>
        </div>
      </div>
    `;
    const topLevel = document.querySelector<HTMLElement>(
      ".prompt-stash-popover",
    )!;
    const layer = document.querySelector<HTMLElement>(
      ".composer-more-layer",
    )!;
    const moreRoot = document.querySelector<HTMLElement>(
      ".composer-more-popover",
    )!;
    const submenu = document.querySelector<HTMLElement>(
      ".composer-more-submenu",
    )!;

    expect(getComputedStyle(topLevel).visibility).toBe("hidden");
    expect(getComputedStyle(layer).visibility).toBe("hidden");
    topLevel.dataset.composerPopoverPositioned = "true";
    layer.dataset.composerPopoverPositioned = "true";
    expect(getComputedStyle(topLevel).visibility).toBe("visible");
    expect(getComputedStyle(layer).visibility).toBe("visible");
    expect(getComputedStyle(moreRoot).visibility).toBe("visible");
    expect(getComputedStyle(submenu).visibility).toBe("visible");
  });

  it("moves and narrows a scratch menu that would otherwise cross its pane", () => {
    document.body.innerHTML = `
      <section class="conversation-split-pane">
        <div class="chat-workspace">
          <button type="button">Scratch prompts</button>
          <div class="composer-popover prompt-stash-popover"></div>
        </div>
      </section>
    `;
    const pane = document.querySelector<HTMLElement>(
      ".conversation-split-pane",
    )!;
    const workspace = document.querySelector<HTMLElement>(".chat-workspace")!;
    const trigger = document.querySelector<HTMLButtonElement>("button")!;
    const popover = document.querySelector<HTMLElement>(".composer-popover")!;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1_180);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(640);
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(rect({
      top: 67,
      right: 555.7,
      bottom: 631,
      left: 292,
    }));
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue(rect({
      top: 99,
      right: 555.7,
      bottom: 631,
      left: 292,
    }));
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect({
      top: 513,
      right: 494,
      bottom: 545,
      left: 462,
    }));
    vi.spyOn(popover, "getBoundingClientRect").mockImplementation(() => {
      const width = Number.parseFloat(popover.style.maxWidth) || 280;
      const [shiftX = 0, shiftY = 0] = popover.style.translate
        .match(/-?\d+(?:\.\d+)?/gu)
        ?.map(Number) ?? [];
      return rect({
        top: 391.7 + shiftY,
        right: 462.2 + shiftX + width,
        bottom: 506.3 + shiftY,
        left: 462.2 + shiftX,
      });
    });
    Object.defineProperties(popover, {
      clientHeight: { configurable: true, value: 114.6 },
      scrollHeight: { configurable: true, value: 114.6 },
    });

    const placement = positionComposerPopover(trigger, popover);
    const positioned = popover.getBoundingClientRect();
    expect(placement).toMatchObject({
      vertical: "above",
      horizontal: "clamped",
    });
    expect(positioned.left).toBeGreaterThanOrEqual(300);
    expect(positioned.right).toBeLessThanOrEqual(547.7);
    expect(positioned.top).toBeGreaterThanOrEqual(107);
    expect(popover.style.overflowY).toBe("auto");
    expect(popover.dataset.composerPopoverPositioned).toBe("true");
  });

  it("lands a content-sized popover with a fractional width exactly on its placement", () => {
    document.body.innerHTML = `<div class="chat-workspace"><button>Model</button><div class="composer-popover"></div></div>`;
    const workspace = document.querySelector<HTMLElement>(".chat-workspace")!;
    const trigger = document.querySelector<HTMLButtonElement>("button")!;
    const popover = document.querySelector<HTMLElement>(".composer-popover")!;
    popover.style.transformOrigin = "180.58px 0px";
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(1_200);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue(rect({ top: 0, left: 0, right: 1_200, bottom: 800 }));
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect({ top: 600, left: 300, right: 400, bottom: 632 }));
    vi.spyOn(popover, "getBoundingClientRect").mockImplementation(() => {
      const [shiftX = 0, shiftY = 0] = popover.style.translate
        .match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gu)
        ?.map(Number) ?? [];
      return rect({ top: 100 + shiftY, right: 461.16 + shiftX, bottom: 220 + shiftY, left: 100 + shiftX });
    });
    Object.defineProperties(popover, {
      offsetWidth: { configurable: true, value: 361 },
      offsetHeight: { configurable: true, value: 120 },
      clientHeight: { configurable: true, value: 120 },
      scrollHeight: { configurable: true, value: 120 },
    });

    const placement = positionComposerPopover(trigger, popover);

    expect(popover.getBoundingClientRect().left).toBe(placement.left);
    expect(popover.getBoundingClientRect().top).toBe(placement.top);
  });

  it("lands on its placement again while reduced motion turns every change into a transition", () => {
    document.body.innerHTML = `<div class="chat-workspace"><button>Access</button><div id="menu"></div></div>`;
    const workspace = document.querySelector<HTMLElement>(".chat-workspace")!;
    const trigger = document.querySelector<HTMLButtonElement>("button")!;
    const popover = document.getElementById("menu")!;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(360);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(420);
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue(rect({ top: 0, left: 0, right: 360, bottom: 420 }));
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect({ top: 360, left: 214, right: 240, bottom: 386 }));
    let painted = 0;
    vi.spyOn(popover, "getBoundingClientRect").mockImplementation(() => {
      const offset = popover.style.transitionProperty === "none"
        ? Number.parseFloat(popover.style.translate) || 0
        : painted;
      return rect({ top: 200, left: offset - 40, right: offset + 240, bottom: 340 });
    });
    Object.defineProperties(popover, {
      clientHeight: { configurable: true, value: 140 },
      scrollHeight: { configurable: true, value: 140 },
    });

    for (let pass = 0; pass < 2; pass += 1) {
      const placement = positionComposerPopover(trigger, popover);
      painted = Number.parseFloat(popover.style.translate) || 0;
      expect(painted - 40).toBe(placement.left);
      expect(placement.left).toBeGreaterThanOrEqual(8);
    }
  });

  it("places the popover again when its own entrance animation ends", () => {
    document.body.innerHTML = `<div class="chat-workspace"><button>Model</button><div class="composer-popover"><span></span></div></div>`;
    const workspace = document.querySelector<HTMLElement>(".chat-workspace")!;
    const trigger = document.querySelector<HTMLButtonElement>("button")!;
    const popover = document.querySelector<HTMLElement>(".composer-popover")!;
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(800);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(640);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue(rect({ top: 64, left: 0, right: 800, bottom: 640 }));
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect({ top: 560, left: 200, right: 360, bottom: 592 }));
    vi.spyOn(popover, "getBoundingClientRect").mockReturnValue(rect({ top: 0, left: 0, right: 320, bottom: 160 }));
    Object.defineProperties(popover, {
      clientHeight: { configurable: true, value: 160 },
      scrollHeight: { configurable: true, value: 160 },
    });

    const stop = observeComposerPopover(trigger, popover, undefined);
    const placed = popover.style.translate;
    popover.style.translate = "0.5px 0.5px";
    popover.querySelector("span")!.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(popover.style.translate).toBe("0.5px 0.5px");
    popover.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(popover.style.translate).toBe(placed);
    stop();
  });

  it("keeps an explicitly opened section through later hover and pointer leave", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useComposerMenus());
    const layer = document.createElement("div");
    const popover = document.createElement("div");
    layer.dataset.composerSubmenuSide = "right";
    layer.append(popover);
    result.current.morePopoverRef.current = popover;

    act(() => result.current.openMoreSection("speed"));
    expect(result.current.moreSection).toBe("speed");

    act(() => {
      result.current.closeMorePreview();
      vi.advanceTimersByTime(180);
    });
    expect(result.current.moreSection).toBe("speed");

    act(() => result.current.previewMoreSection("reasoning"));
    act(() => {
      vi.advanceTimersByTime(140);
    });
    expect(result.current.moreSection).toBe("speed");

    act(() => {
      result.current.closeMorePreview();
      vi.advanceTimersByTime(180);
    });
    expect(result.current.moreSection).toBe("speed");

    act(() => result.current.returnToMoreRoot());
    expect(result.current.moreSection).toBeNull();
  });

  it("does not let an admitted hover dismissal override a later explicit open", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useComposerMenus());
    const layer = document.createElement("div");
    const popover = document.createElement("div");
    layer.dataset.composerSubmenuSide = "right";
    layer.append(popover);
    result.current.morePopoverRef.current = popover;

    act(() => result.current.closeMorePreview());
    vi.spyOn(window, "clearTimeout").mockImplementation(() => undefined);
    act(() => result.current.openMoreSection("speed"));
    act(() => {
      vi.advanceTimersByTime(180);
    });

    expect(result.current.moreSection).toBe("speed");
  });

  it("dismisses a hover-only section after the pointer leaves", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useComposerMenus());
    const layer = document.createElement("div");
    const popover = document.createElement("div");
    layer.dataset.composerSubmenuSide = "right";
    layer.append(popover);
    result.current.morePopoverRef.current = popover;

    act(() => result.current.previewMoreSection("reasoning"));
    act(() => {
      vi.advanceTimersByTime(140);
    });
    expect(result.current.moreSection).toBe("reasoning");

    act(() => {
      result.current.closeMorePreview();
      vi.advanceTimersByTime(180);
    });
    expect(result.current.moreSection).toBeNull();
  });

});
