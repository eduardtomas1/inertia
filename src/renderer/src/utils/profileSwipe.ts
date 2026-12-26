export const PROFILE_SWIPE_COMMIT_DISTANCE = 60;
export const PROFILE_SWIPE_VERTICAL_LIMIT = 30;
export const PROFILE_SWIPE_IDLE_MS = 180;
const TRACK_DEAD_ZONE = 6;
const REGRIP_RISE = 8;

export interface ProfileSwipeInput {
  deltaX: number;
  deltaY: number;
  time: number;
}

export type ProfileSwipePhase = "idle" | "pending" | "tracking" | "committed" | "rejected";

export interface ProfileSwipeState {
  phase: ProfileSwipePhase;
  travelX: number;
  travelY: number;
  lastTime: number;
  lastSign: number;
  peak: number;
  floor: number;
}

export type ProfileSwipeEffect =
  | { kind: "ignore" }
  | { kind: "track"; progress: number }
  | { kind: "commit"; step: 1 | -1 }
  | { kind: "release" };

export interface ProfileSwipeStep {
  state: ProfileSwipeState;
  effect: ProfileSwipeEffect;
}

export const IDLE_PROFILE_SWIPE: ProfileSwipeState = Object.freeze({
  phase: "idle",
  travelX: 0,
  travelY: 0,
  lastTime: Number.NEGATIVE_INFINITY,
  lastSign: 0,
  peak: 0,
  floor: 0,
});

function startsNewGesture(previous: ProfileSwipeState, input: ProfileSwipeInput): boolean {
  if (input.time - previous.lastTime > PROFILE_SWIPE_IDLE_MS) return true;
  if (previous.phase !== "committed" && previous.phase !== "rejected") return false;
  const magnitude = Math.abs(input.deltaX);
  if (magnitude < Math.abs(input.deltaY)) return false;
  if (magnitude >= REGRIP_RISE && previous.lastSign !== 0 && Math.sign(input.deltaX) !== previous.lastSign) return true;
  return previous.floor <= previous.peak / 2
    && magnitude > Math.max(previous.floor * 2, previous.floor + REGRIP_RISE);
}

function withMomentum(state: ProfileSwipeState, input: ProfileSwipeInput): ProfileSwipeState {
  const magnitude = Math.abs(input.deltaX);
  return {
    ...state,
    lastTime: input.time,
    lastSign: magnitude > 0 ? Math.sign(input.deltaX) : state.lastSign,
    peak: Math.max(state.peak, magnitude),
    floor: magnitude > state.peak ? magnitude : Math.min(state.floor, magnitude),
  };
}

export function advanceProfileSwipe(previous: ProfileSwipeState, input: ProfileSwipeInput): ProfileSwipeStep {
  const base = startsNewGesture(previous, input) ? IDLE_PROFILE_SWIPE : previous;
  if (base.phase === "committed" || base.phase === "rejected") {
    return { state: withMomentum(base, input), effect: { kind: "ignore" } };
  }
  const travelX = base.travelX + input.deltaX;
  const travelY = base.travelY + Math.abs(input.deltaY);
  const magnitude = Math.abs(input.deltaX);
  const engaged = base.phase === "tracking";
  const moved: ProfileSwipeState = {
    phase: engaged ? "tracking" : "pending",
    travelX,
    travelY,
    lastTime: input.time,
    lastSign: magnitude > 0 ? Math.sign(input.deltaX) : base.lastSign,
    peak: magnitude,
    floor: magnitude,
  };
  if (Math.abs(travelX) < 2 * travelY && travelY >= PROFILE_SWIPE_VERTICAL_LIMIT) {
    return { state: { ...moved, phase: "rejected" }, effect: engaged ? { kind: "release" } : { kind: "ignore" } };
  }
  if (Math.abs(travelX) >= PROFILE_SWIPE_COMMIT_DISTANCE) {
    return { state: { ...moved, phase: "committed" }, effect: { kind: "commit", step: travelX > 0 ? 1 : -1 } };
  }
  if (Math.abs(travelX) < TRACK_DEAD_ZONE || Math.abs(travelX) < travelY) {
    return { state: moved, effect: engaged ? { kind: "track", progress: 0 } : { kind: "ignore" } };
  }
  return {
    state: { ...moved, phase: "tracking" },
    effect: { kind: "track", progress: Math.max(-1, Math.min(1, -travelX / PROFILE_SWIPE_COMMIT_DISTANCE)) },
  };
}
