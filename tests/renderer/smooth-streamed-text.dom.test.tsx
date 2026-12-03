import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createSmoothRevealState,
  MIN_EMIT_INTERVAL_MS,
  setSmoothStreamingEnabled,
  stepSmoothReveal,
  useSmoothStreamedText,
} from "../../src/renderer/src/hooks/useSmoothStreamedText";

function Reveal({ text }: { text: string }): React.JSX.Element {
  return <p>{useSmoothStreamedText(text)}</p>;
}

afterEach(() => {
  setSmoothStreamingEnabled(false);
  vi.restoreAllMocks();
});

describe("smooth streamed text", () => {
  it("drains a backlog to the full text with commits no closer than the emit interval", () => {
    const state = createSmoothRevealState(0);
    let emitted = 0;
    let lastEmit = -Infinity;
    let now = 1_000;
    let done = false;
    for (let frame = 0; frame < 600 && !done; frame += 1) {
      const step = stepSmoothReveal(state, now, 400, emitted);
      if (step.emitCount !== null) {
        if (step.emitCount < 400) expect(now - lastEmit).toBeGreaterThanOrEqual(MIN_EMIT_INTERVAL_MS);
        expect(step.emitCount).toBeGreaterThan(emitted);
        emitted = step.emitCount;
        lastEmit = now;
      }
      done = step.done;
      now += 16;
    }
    expect(done).toBe(true);
    expect(emitted).toBe(400);
  });

  it("returns the text unchanged while disabled, as in tests", () => {
    const view = render(<Reveal text="Hello" />);
    view.rerender(<Reveal text="Hello there, streaming world" />);
    expect(view.container.textContent).toBe("Hello there, streaming world");
  });

  it("reveals appended text over frames when enabled and shows existing text at once", () => {
    setSmoothStreamingEnabled(true);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const view = render(<Reveal text="Already here" />);
    expect(view.container.textContent).toBe("Already here");

    const full = `Already here${" and more".repeat(20)}`;
    view.rerender(<Reveal text={full} />);
    expect(view.container.textContent).toBe("Already here");

    let now = 0;
    for (let frame = 0; frame < 200 && frames.length > 0; frame += 1) {
      now += 16;
      act(() => frames.shift()!(now));
      if (frame === 3) {
        const partial = view.container.textContent ?? "";
        expect(full.startsWith(partial)).toBe(true);
        expect(partial.length).toBeLessThan(full.length);
      }
    }
    expect(view.container.textContent).toBe(full);
  });

  it("shows replaced text whole instead of animating it", () => {
    setSmoothStreamingEnabled(true);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    const view = render(<Reveal text="First draft" />);
    view.rerender(<Reveal text="Rewritten" />);
    expect(view.container.textContent).toBe("Rewritten");
  });
});
