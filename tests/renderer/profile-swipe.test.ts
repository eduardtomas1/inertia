import { describe, expect, it } from "vitest";

import {
  IDLE_PROFILE_SWIPE,
  PROFILE_SWIPE_COMMIT_DISTANCE,
  PROFILE_SWIPE_IDLE_MS,
  PROFILE_SWIPE_VERTICAL_LIMIT,
  advanceProfileSwipe,
  type ProfileSwipeEffect,
  type ProfileSwipeState,
} from "../../src/renderer/src/utils/profileSwipe";

type Wheel = readonly [deltaX: number, deltaY?: number, gapMs?: number];

function run(events: readonly Wheel[], from: ProfileSwipeState = IDLE_PROFILE_SWIPE, startTime = 1_000) {
  let state = from;
  let time = startTime;
  const effects: ProfileSwipeEffect[] = [];
  for (const [deltaX, deltaY = 0, gapMs = 16] of events) {
    time += gapMs;
    const step = advanceProfileSwipe(state, { deltaX, deltaY, time });
    state = step.state;
    effects.push(step.effect);
  }
  return { state, effects, time };
}

function commits(effects: readonly ProfileSwipeEffect[]): number[] {
  return effects.flatMap((effect) => effect.kind === "commit" ? [effect.step] : []);
}

describe("profile swipe recogniser", () => {
  it("ignores movement inside the dead zone, then follows the fingers", () => {
    const { effects } = run([[3], [2], [10], [15]]);
    expect(effects[0]).toEqual({ kind: "ignore" });
    expect(effects[1]).toEqual({ kind: "ignore" });
    expect(effects[2]).toEqual({ kind: "track", progress: -15 / PROFILE_SWIPE_COMMIT_DISTANCE });
    expect(effects[3]).toEqual({ kind: "track", progress: -30 / PROFILE_SWIPE_COMMIT_DISTANCE });
  });

  it("moves the list right when the fingers move right", () => {
    const { effects } = run([[-12], [-18]]);
    expect(effects).toEqual([
      { kind: "track", progress: 12 / PROFILE_SWIPE_COMMIT_DISTANCE },
      { kind: "track", progress: 30 / PROFILE_SWIPE_COMMIT_DISTANCE },
    ]);
  });

  it("commits exactly at the travel threshold, forward for fingers moving left", () => {
    const below = run([[20], [20], [19]]);
    expect(commits(below.effects)).toEqual([]);
    expect(below.state.phase).toBe("tracking");
    expect(run([[3], [2]]).state.phase).toBe("pending");
    const reached = run([[1]], below.state, below.time);
    expect(reached.effects).toEqual([{ kind: "commit", step: 1 }]);
    expect(reached.state.phase).toBe("committed");
    expect(commits(run([[-30], [-30]]).effects)).toEqual([-1]);
  });

  it("returns to rest when the fingers come back before the threshold", () => {
    const { effects, state } = run([[30], [-20], [-8]]);
    expect(effects.at(-1)).toEqual({ kind: "track", progress: 0 });
    expect(state.phase).toBe("tracking");
  });

  it("switches once per gesture however long the momentum tail runs", () => {
    const tail = Array.from({ length: 40 }, (_, index): Wheel => [Math.max(1, 60 - index * 1.5)]);
    const { effects, state } = run([[25], [40], ...tail]);
    expect(commits(effects)).toEqual([1]);
    expect(effects.slice(2).every((effect) => effect.kind === "ignore")).toBe(true);
    expect(state.phase).toBe("committed");
  });

  it("does not switch again while a fast flick keeps accelerating", () => {
    expect(commits(run([[30], [45], [70], [90], [110], [80], [40], [10]]).effects)).toEqual([1]);
  });

  it("starts a second gesture when the fingers push again during the tail", () => {
    const first = run([[30], [40], [30], [12], [5], [3]]);
    expect(commits(first.effects)).toEqual([1]);
    const second = run([[20], [30], [30]], first.state, first.time);
    expect(commits(second.effects)).toEqual([1]);
  });

  it("starts a second gesture when the direction reverses during the tail", () => {
    const first = run([[30], [40], [20]]);
    const back = run([[-25], [-40]], first.state, first.time);
    expect(commits(back.effects)).toEqual([-1]);
  });

  it("starts fresh after the wheel has been quiet", () => {
    const first = run([[30], [40]]);
    const later = run([[30, 0, PROFILE_SWIPE_IDLE_MS + 1], [30]], first.state, first.time);
    expect(commits(later.effects)).toEqual([1]);
    const halfway = run([[40]]);
    const resumed = run([[40, 0, PROFILE_SWIPE_IDLE_MS + 1]], halfway.state, halfway.time);
    expect(commits(resumed.effects)).toEqual([]);
    expect(resumed.state.travelX).toBe(40);
  });

  it("leaves vertical scrolling alone, even with sideways drift", () => {
    const { effects, state } = run([[2, 12], [3, 14], [4, 10], [40, 30], [40, 30]]);
    expect(commits(effects)).toEqual([]);
    expect(effects.every((effect) => effect.kind === "ignore")).toBe(true);
    expect(state.phase).toBe("rejected");
  });

  it("rejects only once vertical travel reaches the limit", () => {
    const short = run([[0, PROFILE_SWIPE_VERTICAL_LIMIT - 1]]);
    expect(short.state.phase).toBe("pending");
    const reached = run([[0, 1]], short.state, short.time);
    expect(reached.state.phase).toBe("rejected");
  });

  it("lets go of a list that was following when the gesture turns vertical", () => {
    const { effects } = run([[20], [10], [0, 20], [0, 20]]);
    expect(effects[1]).toMatchObject({ kind: "track" });
    expect(effects.at(-1)).toEqual({ kind: "release" });
  });

  it("still commits a mostly horizontal swipe with some vertical wobble", () => {
    expect(commits(run([[20, 4], [25, 6], [25, 5]]).effects)).toEqual([1]);
  });
});
