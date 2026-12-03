import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useDocumentVisibility } from "./useDocumentPresence";

const DRAIN_WINDOW_SECONDS = 0.16;
const MAX_CHARS_PER_SECOND = 2000;
const VELOCITY_LERP = 0.15;
const MAX_FRAME_SECONDS = 0.05;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
export const MIN_EMIT_INTERVAL_MS = 40;

export interface SmoothRevealState {
  shown: number;
  velocity: number;
  lastFrameAt: number;
  lastEmitAt: number;
}

export interface SmoothRevealStep {
  emitCount: number | null;
  done: boolean;
}

let smoothStreamingEnabled = import.meta.env.MODE !== "test";

export function setSmoothStreamingEnabled(enabled: boolean): void {
  smoothStreamingEnabled = enabled;
}

export function createSmoothRevealState(shown: number): SmoothRevealState {
  return { shown, velocity: 0, lastFrameAt: 0, lastEmitAt: 0 };
}

export function stepSmoothReveal(
  state: SmoothRevealState,
  nowMs: number,
  targetLength: number,
  emittedCount: number,
): SmoothRevealStep {
  const dt = state.lastFrameAt ? Math.min((nowMs - state.lastFrameAt) / 1000, MAX_FRAME_SECONDS) : 0;
  state.lastFrameAt = nowMs;
  if (state.shown > targetLength) state.shown = targetLength;
  const backlog = targetLength - state.shown;
  if (backlog <= 0) {
    state.velocity = 0;
    state.lastFrameAt = 0;
    return { emitCount: null, done: true };
  }
  const targetVelocity = Math.min(MAX_CHARS_PER_SECOND, backlog / DRAIN_WINDOW_SECONDS);
  state.velocity += (targetVelocity - state.velocity) * VELOCITY_LERP;
  state.shown = Math.min(targetLength, state.shown + state.velocity * dt);
  if (targetLength - state.shown < 0.001) state.shown = targetLength;
  const nextCount = Math.floor(state.shown);
  const caughtUp = nextCount >= targetLength;
  const emitDue = nextCount !== emittedCount
    && (caughtUp || state.lastEmitAt === 0 || nowMs - state.lastEmitAt >= MIN_EMIT_INTERVAL_MS);
  if (emitDue) state.lastEmitAt = nowMs;
  const done = state.shown >= targetLength;
  if (done) {
    state.velocity = 0;
    state.lastFrameAt = 0;
  }
  return { emitCount: emitDue ? nextCount : null, done };
}

let reducedMotionList: MediaQueryList | null | undefined;

function reducedMotionQuery(): MediaQueryList | null {
  if (reducedMotionList === undefined) {
    reducedMotionList = typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(REDUCED_MOTION_QUERY)
      : null;
  }
  return reducedMotionList;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  const media = reducedMotionQuery();
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

function reducedMotionSnapshot(): boolean {
  return reducedMotionQuery()?.matches ?? true;
}

function reducedMotionServerSnapshot(): boolean {
  return true;
}

function cancelRevealFrame(frameRef: RefObject<number | null>): void {
  if (frameRef.current === null) return;
  window.cancelAnimationFrame(frameRef.current);
  frameRef.current = null;
}

function scheduleRevealFrame(
  frameRef: RefObject<number | null>,
  tickRef: RefObject<(now: number) => void>,
): void {
  if (frameRef.current !== null) return;
  frameRef.current = window.requestAnimationFrame((now) => {
    frameRef.current = null;
    tickRef.current(now);
  });
}

export function useSmoothStreamedText(text: string): string {
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, reducedMotionSnapshot, reducedMotionServerSnapshot);
  const visible = useDocumentVisibility();
  const animate = smoothStreamingEnabled
    && !reducedMotion
    && visible
    && typeof window !== "undefined"
    && typeof window.requestAnimationFrame === "function";
  const [count, setCount] = useState(text.length);
  const [initialState] = useState(() => createSmoothRevealState(text.length));
  const stateRef = useRef(initialState);
  const targetRef = useRef(text);
  const emittedRef = useRef(text.length);
  const animatingRef = useRef(animate);
  const frameRef = useRef<number | null>(null);
  const tickRef = useRef<(now: number) => void>(() => undefined);

  useLayoutEffect(() => {
    tickRef.current = (now: number) => {
      const target = targetRef.current;
      const step = stepSmoothReveal(stateRef.current, now, target.length, emittedRef.current);
      if (step.emitCount !== null) {
        emittedRef.current = step.emitCount;
        setCount(step.emitCount);
      }
      if (!step.done) scheduleRevealFrame(frameRef, tickRef);
    };
  }, []);

  useLayoutEffect(() => {
    const previous = targetRef.current;
    const resumed = animate && !animatingRef.current;
    targetRef.current = text;
    animatingRef.current = animate;
    const appendOnly = text.length >= previous.length && text.startsWith(previous);
    if (!animate || resumed || !appendOnly) {
      cancelRevealFrame(frameRef);
      stateRef.current = createSmoothRevealState(text.length);
      emittedRef.current = text.length;
      if (animate) setCount(text.length);
      return;
    }
    if (text.length > stateRef.current.shown) scheduleRevealFrame(frameRef, tickRef);
  }, [animate, text]);

  useEffect(() => () => cancelRevealFrame(frameRef), []);

  if (!animate || count >= text.length) return text;
  const end = count > 0 && (text.charCodeAt(count - 1) & 0xfc00) === 0xd800 ? count - 1 : count;
  return text.slice(0, end);
}
