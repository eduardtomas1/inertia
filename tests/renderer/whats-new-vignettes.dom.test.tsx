import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VignetteTimeline } from "../../src/renderer/src/components/whats-new/vignette/timeline";
import { COMPOSER_TIMELINE, ComposerVignette } from "../../src/renderer/src/components/whats-new/vignettes/ComposerVignette";
import { ENVIRONMENT_TIMELINE, EnvironmentVignette } from "../../src/renderer/src/components/whats-new/vignettes/EnvironmentVignette";
import { GROUPS_TIMELINE, GroupsVignette } from "../../src/renderer/src/components/whats-new/vignettes/GroupsVignette";
import { PROFILES_TIMELINE, ProfilesVignette } from "../../src/renderer/src/components/whats-new/vignettes/ProfilesVignette";
import { SETTINGS_TIMELINE, SettingsVignette } from "../../src/renderer/src/components/whats-new/vignettes/SettingsVignette";
import type { Vignette } from "../../src/renderer/src/components/whats-new/vignettes/vignetteProps";

const VIGNETTES: ReadonlyArray<readonly [name: string, Vignette, VignetteTimeline<string>]> = [
  ["groups", GroupsVignette, GROUPS_TIMELINE],
  ["profiles", ProfilesVignette, PROFILES_TIMELINE],
  ["composer", ComposerVignette, COMPOSER_TIMELINE],
  ["environment", EnvironmentVignette, ENVIRONMENT_TIMELINE],
  ["settings", SettingsVignette, SETTINGS_TIMELINE],
];

let reducedMotion = false;
let visibility: DocumentVisibilityState = "visible";

function scene(container: HTMLElement): string | null {
  return container.querySelector(".vg-stage")!.getAttribute("data-scene");
}

function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

beforeEach(() => {
  reducedMotion = false;
  visibility = "visible";
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: reducedMotion,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(VIGNETTES)("%s vignette", (name, Vignette, timeline) => {
  it("plays every scene for its hold and loops back to the start", () => {
    const { container } = render(<Vignette playing />);
    expect(container.querySelector(".vg-stage")).toHaveClass(`vg-${name}`);

    for (const [expected, holdMs] of timeline.scenes) {
      expect(scene(container)).toBe(expected);
      act(() => { vi.advanceTimersByTime(holdMs - 1); });
      expect(scene(container)).toBe(expected);
      act(() => { vi.advanceTimersByTime(1); });
    }
    expect(scene(container)).toBe(timeline.scenes[0]![0]);
  });

  it("holds its scene while its panel is not shown and resumes from there", () => {
    const [[first, firstHold], [second]] = timeline.scenes as [readonly [string, number], readonly [string, number]];
    const { container, rerender } = render(<Vignette playing={false} />);

    act(() => { vi.advanceTimersByTime(60_000); });
    expect(scene(container)).toBe(first);
    expect(vi.getTimerCount()).toBe(0);

    rerender(<Vignette playing />);
    act(() => { vi.advanceTimersByTime(firstHold); });
    expect(scene(container)).toBe(second);
  });

  it("pauses while the window is hidden", () => {
    const [[first, firstHold], [second]] = timeline.scenes as [readonly [string, number], readonly [string, number]];
    const { container } = render(<Vignette playing />);

    setVisibility("hidden");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(scene(container)).toBe(first);
    expect(vi.getTimerCount()).toBe(0);

    setVisibility("visible");
    act(() => { vi.advanceTimersByTime(firstHold); });
    expect(scene(container)).toBe(second);
  });

  it("shows one complete still frame and schedules nothing under reduced motion", () => {
    reducedMotion = true;
    const { container } = render(<Vignette playing />);

    expect(scene(container)).toBe(timeline.still);
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(scene(container)).toBe(timeline.still);
    expect(container.querySelector(".vg-stage")!.textContent!.trim()).not.toBe("");
  });

  it("uses a still frame that is one of its scenes, with positive holds", () => {
    const scenes = timeline.scenes.map(([id]) => id);
    expect(scenes).toContain(timeline.still);
    expect(new Set(scenes).size).toBe(scenes.length);
    expect(timeline.still).not.toBe("reset");
    expect(timeline.scenes.every(([, holdMs]) => holdMs >= 150)).toBe(true);
  });

  it("is decorative: hidden from assistive technology and without controls", () => {
    const { container } = render(<Vignette playing />);
    const stage = container.querySelector(".vg-stage")!;

    expect(stage).toHaveAttribute("aria-hidden", "true");
    expect(stage).toHaveAttribute("inert");
    expect(stage.querySelectorAll("button, a, input, select, textarea, [tabindex], img, video")).toHaveLength(0);
  });
});
