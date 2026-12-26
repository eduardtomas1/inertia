import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import {
  IDLE_PROFILE_SWIPE,
  PROFILE_SWIPE_IDLE_MS,
  advanceProfileSwipe,
} from "../utils/profileSwipe";
import type { ProfileMotionTargets } from "../utils/profileSwitchMotionRuntime";
import type { WorkScopeDirection } from "../utils/workScope";

type MotionRuntime = typeof import("../utils/profileSwitchMotionRuntime");

let runtime: MotionRuntime | null = null;
let runtimePromise: Promise<MotionRuntime> | null = null;

function loadRuntime(): void {
  runtimePromise ??= import("../utils/profileSwitchMotionRuntime");
  void runtimePromise.then((loaded) => { runtime = loaded; }, () => { runtimePromise = null; });
}

const HORIZONTAL_SCROLLER = "[data-profile-swipe-exempt]";
const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], dialog[open]';

function scrollsSideways(target: EventTarget | null): boolean {
  const scroller = target instanceof Element ? target.closest<HTMLElement>(HORIZONTAL_SCROLLER) : null;
  return scroller !== null && scroller.scrollWidth > scroller.clientWidth;
}

interface ProfileSwitchMotionOptions {
  sidebarRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  streamRef: RefObject<HTMLElement | null>;
  shelfRef: RefObject<HTMLElement | null>;
  swipeEnabled: boolean;
  motionEnabled: boolean;
  scopeKey: string | null;
  directionOf: (previousKey: string) => WorkScopeDirection;
  onStep: (step: 1 | -1) => boolean;
}

export function useProfileSwitchMotion({
  sidebarRef,
  scrollerRef,
  streamRef,
  shelfRef,
  swipeEnabled,
  motionEnabled,
  scopeKey,
  directionOf,
  onStep,
}: ProfileSwitchMotionOptions): void {
  const latest = useRef({ directionOf, motionEnabled, onStep });
  useLayoutEffect(() => { latest.current = { directionOf, motionEnabled, onStep }; });
  const swipeDirection = useRef<WorkScopeDirection | null>(null);
  const targets = (): ProfileMotionTargets | null => {
    const scroller = scrollerRef.current;
    return scroller ? { scroller, stream: streamRef.current, shelf: shelfRef.current } : null;
  };
  const targetsRef = useRef(targets);
  useLayoutEffect(() => { targetsRef.current = targets; });

  useEffect(() => {
    if (motionEnabled) loadRuntime();
  }, [motionEnabled]);

  useEffect(() => {
    const sidebar = sidebarRef.current;
    if (!swipeEnabled || !sidebar) return;
    let state = IDLE_PROFILE_SWIPE;
    let lapse = 0;
    const rest = (): void => {
      delete sidebar.dataset.profileSwiping;
      const current = targetsRef.current();
      if (current) runtime?.releaseProfileSwipe(current);
    };
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.shiftKey || event.deltaMode !== 0 || scrollsSideways(event.target)) return;
      if (sidebar.ownerDocument.querySelector(MODAL_SELECTOR)) return;
      const step = advanceProfileSwipe(state, { deltaX: event.deltaX, deltaY: event.deltaY, time: event.timeStamp });
      state = step.state;
      window.clearTimeout(lapse);
      if (step.effect.kind === "track") {
        const current = targetsRef.current();
        if (latest.current.motionEnabled && current && runtime) {
          sidebar.dataset.profileSwiping = "";
          runtime.followProfileSwipe(current, step.effect.progress);
        }
        lapse = window.setTimeout(() => {
          state = IDLE_PROFILE_SWIPE;
          rest();
        }, PROFILE_SWIPE_IDLE_MS);
      } else if (step.effect.kind === "release") {
        rest();
      } else if (step.effect.kind === "commit") {
        if (latest.current.onStep(step.effect.step)) {
          delete sidebar.dataset.profileSwiping;
          swipeDirection.current = step.effect.step > 0 ? "forward" : "backward";
        } else {
          rest();
        }
      }
    };
    sidebar.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      sidebar.removeEventListener("wheel", onWheel);
      window.clearTimeout(lapse);
      rest();
    };
  }, [sidebarRef, swipeEnabled]);

  const shownKey = useRef(scopeKey);
  useLayoutEffect(() => {
    const previousKey = shownKey.current;
    if (previousKey === scopeKey) return;
    shownKey.current = scopeKey;
    if (previousKey === null || scopeKey === null) return;
    const direction = swipeDirection.current ?? latest.current.directionOf(previousKey);
    swipeDirection.current = null;
    const current = targetsRef.current();
    if (!current) return;
    current.scroller.scrollTop = 0;
    if (latest.current.motionEnabled && runtime) runtime.dealInProfile(current, direction);
    else runtime?.settleProfileSwitch(current);
  }, [scopeKey]);
}
