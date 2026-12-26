import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useProfileSwitchMotion } from "../../src/renderer/src/hooks/useProfileSwitchMotion";
import { PROFILE_SWIPE_IDLE_MS } from "../../src/renderer/src/utils/profileSwipe";
import {
  PROFILE_DEAL_IN_MS,
  PROFILE_SWIPE_RELEASE_MS,
} from "../../src/renderer/src/utils/profileSwitchMotionRuntime";
import { SIDEBAR_INDEX_EASING } from "../../src/renderer/src/utils/sidebarIndexMotionRuntime";
import type { WorkScopeDirection } from "../../src/renderer/src/utils/workScope";

const happyDomAnimateDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");

interface HarnessProps {
  scopeKey: string | null;
  swipeEnabled?: boolean;
  motionEnabled?: boolean;
  direction?: WorkScopeDirection;
  onStep: (step: 1 | -1) => boolean;
}

function Harness({ scopeKey, swipeEnabled = true, motionEnabled = true, direction = "forward", onStep }: HarnessProps) {
  const sidebarRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLElement>(null);
  useProfileSwitchMotion({
    sidebarRef,
    scrollerRef,
    streamRef,
    shelfRef,
    swipeEnabled,
    motionEnabled,
    scopeKey,
    directionOf: () => direction,
    onStep,
  });
  return (
    <aside ref={sidebarRef} data-testid="sidebar">
      <div ref={scrollerRef} data-testid="scroller">
        <div ref={streamRef} data-testid="stream">rows</div>
      </div>
      <section ref={shelfRef} data-testid="shelf">working</section>
      <div data-testid="chips" data-profile-swipe-exempt="">chips</div>
    </aside>
  );
}

function animationStub(): Animation {
  const events = new EventTarget();
  return {
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    cancel: vi.fn(),
    finished: new Promise<Animation>(() => undefined),
  } as unknown as Animation;
}

function installAnimate() {
  const animate = vi.fn<HTMLElement["animate"]>(() => animationStub());
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  return animate;
}

async function mount(props: Partial<HarnessProps> = {}) {
  const onStep = props.onStep ?? vi.fn(() => true);
  const view = render(<Harness scopeKey="all" {...props} onStep={onStep} />);
  await vi.dynamicImportSettled();
  const element = (id: string): HTMLElement => view.getByTestId(id);
  let time = 1_000;
  const wheel = (deltaX: number, deltaY = 0, init: WheelEventInit = {}, target = element("stream")): void => {
    time += 16;
    const event = new WheelEvent("wheel", { bubbles: true, deltaX, deltaY, ...init });
    Object.defineProperty(event, "timeStamp", { value: time });
    act(() => { target.dispatchEvent(event); });
  };
  const show = (scopeKey: string | null, next: Partial<HarnessProps> = {}): void => {
    view.rerender(<Harness {...props} {...next} scopeKey={scopeKey} onStep={onStep} />);
  };
  return { ...view, element, onStep, show, wheel };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (happyDomAnimateDescriptor) Object.defineProperty(HTMLElement.prototype, "animate", happyDomAnimateDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

describe("profile swipe on the sidebar", () => {
  it("moves, shrinks and fades the list with the fingers and dims the working shelf", async () => {
    installAnimate();
    const view = await mount();
    view.wheel(30);
    const stream = view.element("stream");
    expect(stream.style.transform).toBe("translate3d(-9px, 0, 0) scale(0.9925)");
    expect(stream.style.opacity).toBe("0.9");
    expect(stream.style.willChange).toBe("transform, opacity");
    expect(view.element("shelf").style.opacity).toBe("0.9");
    expect(view.element("shelf").style.transform).toBe("");
    expect(view.element("sidebar")).toHaveAttribute("data-profile-swiping");
    view.wheel(-45);
    expect(stream.style.transform).toBe("translate3d(4.5px, 0, 0) scale(0.99625)");
    expect(view.onStep).not.toHaveBeenCalled();
  });

  it("switches once at the threshold and ignores the rest of the gesture", async () => {
    installAnimate();
    const view = await mount();
    for (const delta of [30, 40, 50, 40, 25, 12, 6, 3, 1]) view.wheel(delta);
    expect(view.onStep).toHaveBeenCalledExactlyOnceWith(1);
    expect(view.element("sidebar")).not.toHaveAttribute("data-profile-swiping");
  });

  it("switches backwards when the fingers move right", async () => {
    installAnimate();
    const view = await mount();
    view.wheel(-35);
    view.wheel(-35);
    expect(view.onStep).toHaveBeenCalledExactlyOnceWith(-1);
  });

  it("lets the list settle back when the fingers stop short", async () => {
    const animate = installAnimate();
    const view = await mount();
    vi.useFakeTimers();
    view.wheel(30);
    act(() => { vi.advanceTimersByTime(PROFILE_SWIPE_IDLE_MS - 1); });
    expect(animate).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    const stream = view.element("stream");
    expect(stream.style.transform).toBe("");
    expect(stream.style.opacity).toBe("");
    expect(stream.style.willChange).toBe("");
    expect(view.element("sidebar")).not.toHaveAttribute("data-profile-swiping");
    expect(animate.mock.contexts).toEqual([stream, view.element("shelf")]);
    expect(animate.mock.calls[0]).toEqual([
      [{ opacity: "0.9", transform: "translate3d(-9px, 0, 0) scale(0.9925)" }, { opacity: 1, transform: "none" }],
      { duration: PROFILE_SWIPE_RELEASE_MS, easing: SIDEBAR_INDEX_EASING },
    ]);
    expect(view.onStep).not.toHaveBeenCalled();
  });

  it("settles back when there is no other profile to switch to", async () => {
    const animate = installAnimate();
    const view = await mount({ onStep: vi.fn(() => false) });
    view.wheel(30);
    view.wheel(40);
    expect(view.onStep).toHaveBeenCalledOnce();
    expect(view.element("stream").style.transform).toBe("");
    expect(animate).toHaveBeenCalled();
    expect(view.element("sidebar")).not.toHaveAttribute("data-profile-swiping");
  });

  it("leaves vertical scrolling, pinch, shift-scroll and line wheels alone", async () => {
    installAnimate();
    const view = await mount();
    for (const [deltaX, deltaY] of [[2, 14], [3, 16], [5, 18], [30, 40], [40, 40]] as const) view.wheel(deltaX, deltaY);
    view.wheel(80, 0, { ctrlKey: true });
    view.wheel(80, 0, { shiftKey: true });
    view.wheel(80, 0, { deltaMode: 1 });
    expect(view.onStep).not.toHaveBeenCalled();
    expect(view.element("stream").style.transform).toBe("");
    expect(view.element("sidebar")).not.toHaveAttribute("data-profile-swiping");
  });

  it("lets an overflowing chip row scroll sideways instead of switching", async () => {
    installAnimate();
    const view = await mount();
    const chips = view.element("chips");
    Object.defineProperty(chips, "scrollWidth", { configurable: true, value: 400 });
    Object.defineProperty(chips, "clientWidth", { configurable: true, value: 200 });
    view.wheel(80, 0, {}, chips);
    expect(view.onStep).not.toHaveBeenCalled();
    Object.defineProperty(chips, "scrollWidth", { configurable: true, value: 200 });
    view.wheel(80, 0, {}, chips);
    expect(view.onStep).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("leaves the list alone while a dialog has the window", async () => {
    const view = await mount();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.append(dialog);
    view.wheel(30);
    view.wheel(40);
    view.wheel(50);
    expect(view.onStep).not.toHaveBeenCalled();
    expect(view.element("stream").style.transform).toBe("");
    dialog.remove();
    view.wheel(30);
    view.wheel(40);
    expect(view.onStep).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("does nothing where swiping is turned off", async () => {
    installAnimate();
    const view = await mount({ swipeEnabled: false });
    view.wheel(80);
    expect(view.onStep).not.toHaveBeenCalled();
    expect(view.element("stream").style.transform).toBe("");
  });

  it("still switches on a swipe with reduced motion, without moving the list", async () => {
    const animate = installAnimate();
    const view = await mount({ motionEnabled: false });
    view.wheel(30);
    expect(view.element("stream").style.transform).toBe("");
    expect(view.element("sidebar")).not.toHaveAttribute("data-profile-swiping");
    view.wheel(40);
    expect(view.onStep).toHaveBeenCalledExactlyOnceWith(1);
    expect(animate).not.toHaveBeenCalled();
  });
});

describe("profile deal-in", () => {
  it("returns the list to the top and deals it in from the side it came from", async () => {
    const animate = installAnimate();
    const view = await mount();
    const scroller = view.element("scroller");
    scroller.scrollTop = 480;
    view.show("profile:work");
    expect(scroller.scrollTop).toBe(0);
    expect(animate.mock.contexts).toEqual([view.element("stream"), view.element("shelf")]);
    expect(animate.mock.calls[0]).toEqual([
      [{ opacity: 0.35, transform: "translate3d(28px, 0, 0) scale(0.96)" }, { opacity: 1, transform: "none" }],
      { duration: PROFILE_DEAL_IN_MS, easing: SIDEBAR_INDEX_EASING },
    ]);
    expect(animate.mock.calls[1]).toEqual([
      [{ opacity: 0.35 }, { opacity: 1 }],
      { duration: PROFILE_DEAL_IN_MS, easing: SIDEBAR_INDEX_EASING },
    ]);
    animate.mockClear();
    view.show("all", { direction: "backward" });
    expect(animate.mock.calls[0]![0]).toEqual([
      { opacity: 0.35, transform: "translate3d(-28px, 0, 0) scale(0.96)" },
      { opacity: 1, transform: "none" },
    ]);
  });

  it("follows the swipe direction and clears the followed offset before dealing in", async () => {
    const animate = installAnimate();
    const view = await mount({ direction: "forward" });
    view.wheel(-30);
    view.wheel(-40);
    expect(view.element("stream").style.transform).not.toBe("");
    view.show("profile:personal");
    expect(view.element("stream").style.transform).toBe("");
    expect(view.element("stream").style.opacity).toBe("");
    expect(view.element("shelf").style.opacity).toBe("");
    expect(animate.mock.calls[0]![0]).toEqual([
      { opacity: 0.35, transform: "translate3d(-28px, 0, 0) scale(0.96)" },
      { opacity: 1, transform: "none" },
    ]);
  });

  it("marks the list as moving until the deal-in ends, however it ends", async () => {
    const animate = installAnimate();
    const view = await mount();
    const stream = view.element("stream");
    expect(stream).not.toHaveAttribute("data-profile-motion");
    view.show("profile:work");
    expect(stream).toHaveAttribute("data-profile-motion");
    expect(view.element("shelf")).toHaveAttribute("data-profile-motion");
    const played = (index: number): Animation => animate.mock.results[index]!.value as Animation;
    played(0).dispatchEvent(new Event("finish"));
    expect(stream).not.toHaveAttribute("data-profile-motion");

    view.show("profile:personal");
    expect(stream).toHaveAttribute("data-profile-motion");
    view.show("all");
    played(2).dispatchEvent(new Event("cancel"));
    expect(stream).toHaveAttribute("data-profile-motion");
    played(4).dispatchEvent(new Event("cancel"));
    expect(stream).not.toHaveAttribute("data-profile-motion");
  });

  it("does not deal the list in when the app opens on a remembered profile", async () => {
    const animate = installAnimate();
    const view = await mount({ scopeKey: null });
    view.element("scroller").scrollTop = 120;
    view.show("profile:work");
    expect(animate).not.toHaveBeenCalled();
    expect(view.element("stream")).not.toHaveAttribute("data-profile-motion");
    expect(view.element("scroller").scrollTop).toBe(120);
    view.show("all", { direction: "backward" });
    expect(animate.mock.calls[0]![0]).toEqual([
      { opacity: 0.35, transform: "translate3d(-28px, 0, 0) scale(0.96)" },
      { opacity: 1, transform: "none" },
    ]);
  });

  it("does not animate on first paint or when the scope is unchanged", async () => {
    const animate = installAnimate();
    const view = await mount();
    view.show("all");
    expect(animate).not.toHaveBeenCalled();
  });

  it("switches instantly with reduced motion and still returns to the top", async () => {
    const animate = installAnimate();
    const view = await mount({ motionEnabled: false });
    view.element("scroller").scrollTop = 300;
    view.show("profile:work");
    expect(view.element("scroller").scrollTop).toBe(0);
    expect(animate).not.toHaveBeenCalled();
  });
});
