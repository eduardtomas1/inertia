import { SIDEBAR_INDEX_EASING, cancelSidebarIndexMotion } from "./sidebarIndexMotionRuntime";
import type { WorkScopeDirection } from "./workScope";

export const PROFILE_SWIPE_TRAVEL = 18;
export const PROFILE_SWIPE_SCALE = 0.015;
export const PROFILE_SWIPE_FADE = 0.2;
export const PROFILE_SWIPE_RELEASE_MS = 160;
export const PROFILE_DEAL_IN_TRAVEL = 28;
export const PROFILE_DEAL_IN_SCALE = 0.96;
export const PROFILE_DEAL_IN_OPACITY = 0.35;
export const PROFILE_DEAL_IN_MS = 260;

export interface ProfileMotionTargets {
  scroller: HTMLElement;
  stream: HTMLElement | null;
}

const animations = new WeakMap<HTMLElement, Animation>();
const ignoreCancellation = (): void => undefined;

function animate(element: HTMLElement, keyframes: Keyframe[], duration: number): void {
  stop(element);
  if (typeof element.animate !== "function") return;
  const animation = element.animate(keyframes, { duration, easing: SIDEBAR_INDEX_EASING });
  animations.set(element, animation);
  void animation.finished.catch(ignoreCancellation);
}

function stop(element: HTMLElement): void {
  const animation = animations.get(element);
  if (!animation) return;
  animations.delete(element);
  void animation.finished.catch(ignoreCancellation);
  animation.cancel();
}

function swipeTransform(progress: number): string {
  return `translate3d(${PROFILE_SWIPE_TRAVEL * progress}px, 0, 0) scale(${1 - PROFILE_SWIPE_SCALE * Math.abs(progress)})`;
}

function anchorToViewport({ scroller, stream }: ProfileMotionTargets): void {
  if (stream) stream.style.transformOrigin = `50% ${scroller.scrollTop + scroller.clientHeight / 2}px`;
}

function clearInline(element: HTMLElement | null): void {
  if (!element) return;
  element.style.transform = "";
  element.style.opacity = "";
  element.style.transformOrigin = "";
  element.style.willChange = "";
}

export function followProfileSwipe(targets: ProfileMotionTargets, progress: number): void {
  const { stream } = targets;
  if (!stream) return;
  stop(stream);
  if (!stream.style.willChange) {
    stream.style.willChange = "transform, opacity";
    anchorToViewport(targets);
  }
  stream.style.transform = swipeTransform(progress);
  stream.style.opacity = String(1 - PROFILE_SWIPE_FADE * Math.abs(progress));
}

export function releaseProfileSwipe({ stream }: ProfileMotionTargets): void {
  if (!stream || (!stream.style.transform && !stream.style.opacity)) return;
  const from: Keyframe = { opacity: stream.style.opacity || "1", transform: stream.style.transform || "none" };
  clearInline(stream);
  animate(stream, [from, { opacity: 1, transform: "none" }], PROFILE_SWIPE_RELEASE_MS);
}

export function settleProfileSwitch({ stream }: ProfileMotionTargets): void {
  if (!stream) return;
  stop(stream);
  clearInline(stream);
}

export function dealInProfile(targets: ProfileMotionTargets, direction: WorkScopeDirection): void {
  settleProfileSwitch(targets);
  const { stream } = targets;
  if (!stream) return;
  const offset = direction === "forward" ? PROFILE_DEAL_IN_TRAVEL : -PROFILE_DEAL_IN_TRAVEL;
  cancelSidebarIndexMotion(stream);
  anchorToViewport(targets);
  animate(stream, [
    { opacity: PROFILE_DEAL_IN_OPACITY, transform: `translate3d(${offset}px, 0, 0) scale(${PROFILE_DEAL_IN_SCALE})` },
    { opacity: 1, transform: "none" },
  ], PROFILE_DEAL_IN_MS);
  const animation = animations.get(stream);
  const restoreOrigin = (): void => {
    if (animations.get(stream) === animation) stream.style.transformOrigin = "";
  };
  animation?.addEventListener("finish", restoreOrigin, { once: true });
  animation?.addEventListener("cancel", restoreOrigin, { once: true });
}
