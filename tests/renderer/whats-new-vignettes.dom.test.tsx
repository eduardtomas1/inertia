import { act, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VignetteTimeline } from "../../src/renderer/src/components/whats-new/vignette/timeline";
import { STATUS_TIMELINE, StatusVignette } from "../../src/renderer/src/components/whats-new/vignettes/StatusVignette";
import { ENVIRONMENT_TIMELINE, EnvironmentVignette } from "../../src/renderer/src/components/whats-new/vignettes/EnvironmentVignette";
import { GROUPS_TIMELINE, GroupsVignette } from "../../src/renderer/src/components/whats-new/vignettes/GroupsVignette";
import { PROFILES_TIMELINE, ProfilesVignette } from "../../src/renderer/src/components/whats-new/vignettes/ProfilesVignette";
import {
  SETTINGS_INDEX_GROUPS,
  SETTINGS_TIMELINE,
  SettingsVignette,
} from "../../src/renderer/src/components/whats-new/vignettes/SettingsVignette";
import { SIDEBAR_TIMELINE, SidebarVignette } from "../../src/renderer/src/components/whats-new/vignettes/SidebarVignette";
import {
  BriefVignette, ComputerUseVignette, DictationVignette, FollowVignette,
  MascotVignette, ReviewVignette, WatcherVignette, WorktreeVignette, WORKFLOW_TIMELINE,
} from "../../src/renderer/src/components/whats-new/vignettes/WorkflowVignettes";
import type { SettingsSummaryContext } from "../../src/renderer/src/components/settings/settingsSummaries";
import { SETTINGS_SECTION_GROUPS } from "../../src/renderer/src/components/settingsSections";
import { COLOR_THEME_OPTIONS } from "../../src/renderer/src/utils/colorThemes";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import type { Vignette } from "../../src/renderer/src/components/whats-new/vignettes/vignetteProps";

const VIGNETTES: ReadonlyArray<readonly [name: string, Vignette, VignetteTimeline<string>]> = [
  ["watcher", WatcherVignette, WORKFLOW_TIMELINE],
  ["brief", BriefVignette, WORKFLOW_TIMELINE],
  ["reviews", ReviewVignette, WORKFLOW_TIMELINE],
  ["follow", FollowVignette, WORKFLOW_TIMELINE],
  ["worktree", WorktreeVignette, WORKFLOW_TIMELINE],
  ["dictation", DictationVignette, WORKFLOW_TIMELINE],
  ["computer-use", ComputerUseVignette, WORKFLOW_TIMELINE],
  ["mascot", MascotVignette, WORKFLOW_TIMELINE],
  ["sidebar", SidebarVignette, SIDEBAR_TIMELINE],
  ["groups", GroupsVignette, GROUPS_TIMELINE],
  ["profiles", ProfilesVignette, PROFILES_TIMELINE],
  ["status", StatusVignette, STATUS_TIMELINE],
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

function advanceTo(timeline: VignetteTimeline<string>, target: string, from = timeline.scenes[0]![0]): void {
  const start = timeline.scenes.findIndex(([id]) => id === from);
  for (const [id, holdMs] of timeline.scenes.slice(start)) {
    if (id === target) return;
    act(() => { vi.advanceTimersByTime(holdMs); });
  }
  throw new Error(`Unknown scene ${target}`);
}

function texts(container: HTMLElement, selector: string): string[] {
  return [...container.querySelectorAll(selector)].map((node) => node.textContent ?? "");
}

function waitingOn(container: HTMLElement): string[] {
  return texts(container, ".activity-thread-context-text[data-waiting-on]");
}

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

    setVisibility("visible");
    act(() => { vi.advanceTimersByTime(firstHold); });
    expect(scene(container)).toBe(second);
  });

  it("shows one complete still frame under reduced motion", () => {
    reducedMotion = true;
    const { container } = render(<Vignette playing />);

    expect(scene(container)).toBe(timeline.still);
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

  it("is out of reach of the keyboard, the pointer and assistive technology", () => {
    const { container } = render(<Vignette playing />);
    const stage = container.querySelector(".vg-stage")!;

    expect(stage).toHaveAttribute("aria-hidden", "true");
    expect(stage).toHaveAttribute("inert");
    expect(document.activeElement).toBe(document.body);
  });
});

describe("sidebar vignette", () => {
  it("moves a chat between the real sections as its state changes", () => {
    const { container } = render(<SidebarVignette playing />);
    const sections = (): string[] => texts(container, ".work-thread-section > h2");
    const titles = (section: string): string[] => texts(container, `[data-work-section="${section}"] .activity-thread-title`);

    expect(sections()).toEqual(["Needs you1", "Idle1", "Working2"]);
    expect(titles("working")).toEqual(["Fix the sign-in redirect", "Test on a phone"]);
    expect(waitingOn(container)).toEqual(["Which plan should the page lead with?"]);

    advanceTo(SIDEBAR_TIMELINE, "asks");
    expect(sections()).toEqual(["Needs you2", "Idle1", "Working1"]);
    expect(titles("needs-you")).toEqual(["Fix the sign-in redirect", "Draft the pricing page"]);
    expect(container.querySelector('[data-work-section="needs-you"]')).toHaveClass("status-approval");
    expect(waitingOn(container)).toEqual(["git push origin fix/sign-in-redirect", "Which plan should the page lead with?"]);

    advanceTo(SIDEBAR_TIMELINE, "finished", "asks");
    expect(titles("needs-you")).toEqual(["Draft the pricing page", "Test on a phone"]);
    expect(texts(container, '[data-work-section="needs-you"].is-unread .activity-thread-title')).toEqual(["Test on a phone"]);
    expect(titles("working")).toEqual(["Fix the sign-in redirect"]);
    expect(waitingOn(container)).toEqual(["Which plan should the page lead with?"]);
    expect(container.querySelectorAll('[data-work-section="idle"] .activity-thread-dot > *')).toHaveLength(0);
  });

  it("shows the command and the question under the titles in its still frame", () => {
    reducedMotion = true;
    const { container } = render(<SidebarVignette playing />);

    expect(waitingOn(container)).toEqual(["git push origin fix/sign-in-redirect", "Which plan should the page lead with?"]);
    expect(container.querySelector('.status-approval [data-waiting-on]')).toHaveTextContent("git push origin fix/sign-in-redirect");
    expect(container.querySelector('.status-input [data-waiting-on]')).toHaveTextContent("Which plan should the page lead with?");
    expect(container.querySelector(".status-approval .activity-thread-mark .project-monogram")).not.toBeNull();
    expect(container.querySelectorAll('.activity-thread-provider [data-provider-icon-kind="official"]')).toHaveLength(4);
    expect(container.querySelector('.status-input .activity-thread-provider [data-provider-id="claude"]')).not.toBeNull();
  });
});

describe("groups vignette", () => {
  it("drags a chat into the group and the real heading counts it", () => {
    const { container } = render(<GroupsVignette playing />);
    const count = (): string => container.querySelector(".work-group-count")!.textContent!;
    const members = (): string[] => texts(container, ".work-group-member .activity-thread-title");
    const sections = (): string[] => texts(container, ".work-thread-section > h2 > span:first-child");

    expect(container.querySelector(".work-group-name")).toHaveTextContent("Launch week");
    expect(count()).toBe("2");
    expect(members()).toEqual(["Fix the sign-in redirect", "Write the release notes"]);
    expect(sections()).toEqual(["Needs you", "Idle", "Working"]);
    expect(container.querySelector(".work-group-heading")).toHaveAttribute("data-work-section", "needs-you");
    expect(texts(container, '[data-work-section="working"] .activity-thread-title')).toEqual(["Test on a phone"]);
    expect(waitingOn(container)).toEqual(["git push origin fix/sign-in-redirect", "Should the notes mention the new pricing?"]);

    advanceTo(GROUPS_TIMELINE, "lift");
    expect(texts(container, ".work-drag-lift .activity-thread-title")).toEqual(["Test on a phone"]);
    expect(container.querySelectorAll(".work-drag-gap")).toHaveLength(1);

    act(() => { vi.advanceTimersByTime(GROUPS_TIMELINE.scenes[2]![1]); });
    expect(container.querySelector(".work-group-member .work-drag-gap")).not.toBeNull();
    expect(container.querySelector(".work-drag-lift-row")).toHaveClass("is-member");
    expect(count()).toBe("2");

    act(() => { vi.advanceTimersByTime(GROUPS_TIMELINE.scenes[3]![1]); });
    expect(container.querySelector(".work-drag-lift")).toBeNull();
    expect(count()).toBe("3");
    expect(members()).toEqual(["Fix the sign-in redirect", "Test on a phone", "Write the release notes"]);
    expect(sections()).toEqual(["Needs you", "Idle"]);
  });

  it("folds the group and keeps the count", () => {
    const { container } = render(<GroupsVignette playing />);
    advanceTo(GROUPS_TIMELINE, "folded");

    expect(container.querySelector(".work-group-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelectorAll(".work-group-member")).toHaveLength(0);
    expect(container.querySelector(".work-group-count")).toHaveTextContent("3");
    expect(texts(container, ".activity-thread-title")).toEqual(["Tidy the changelog"]);
  });
});

describe("profiles vignette", () => {
  it("switches profile on the real chip strip and the list follows", () => {
    const { container } = render(<ProfilesVignette playing />);
    const pressed = (): string[] => [...container.querySelectorAll('.profile-chip[aria-pressed="true"]')]
      .map((chip) => chip.getAttribute("aria-label")!);
    const titles = (): string[] => texts(container, ".activity-thread-title");

    const sections = (): string[] => texts(container, ".work-thread-section > h2 > span:first-child");

    expect(pressed()).toEqual(["All projects"]);
    expect(titles()).toHaveLength(4);
    expect(sections()).toEqual(["Needs you", "Idle", "Working"]);
    expect(container.querySelector('[data-profile-chip="profile:whats-new:Product"]')).toHaveAttribute("data-profile-signal", "approval");
    expect(waitingOn(container)).toEqual(["git push origin fix/sign-in-redirect"]);

    advanceTo(PROFILES_TIMELINE, "writing");
    expect(pressed()).toEqual(["Writing"]);
    expect(titles()).toEqual(["Draft the pricing page", "Write the release notes"]);
    expect(sections()).toEqual(["Idle"]);
    expect(container.querySelector(".profile-label-pill")).toHaveTextContent("Writing");

    advanceTo(PROFILES_TIMELINE, "work", "writing");
    expect(pressed()).toEqual(["Product"]);
    expect(titles()).toEqual(["Fix the sign-in redirect", "Test on a phone"]);
  });
});

describe("status vignette", () => {
  it("grows the real status pill into an approval panel and back", () => {
    const { container } = render(<StatusVignette playing />);
    const item = (): HTMLElement | null => container.querySelector(".status-item");

    expect(item()).toBeNull();
    expect(container.querySelector(".send-button")).not.toHaveClass("stop-button");
    expect(texts(container, ".composer-setting-value")).toEqual(["High", "Supervised", "Build"]);
    expect(texts(container, ".usage-context-ring-label")).toEqual(["66"]);
    expect(container.querySelector(".composer-input-actions > .send-button .composer-send-motion-icon")).toBeInTheDocument();

    advanceTo(STATUS_TIMELINE, "working");
    expect(item()).toHaveAttribute("data-status-kind", "working");
    expect(item()).toHaveAttribute("data-status-form", "pill");
    expect(container.querySelector(".send-button")).toHaveClass("stop-button");

    act(() => { vi.advanceTimersByTime(STATUS_TIMELINE.scenes[1]![1]); });
    expect(item()).toHaveAttribute("data-status-kind", "approval");
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(within(item()!).getByText("Approval needed")).toBeInTheDocument();
    expect(texts(container, ".status-panel-actions [data-agent-request-decision]")).toEqual(["Decline", "Approve once"]);

    act(() => { vi.advanceTimersByTime(STATUS_TIMELINE.scenes[2]![1]); });
    expect(item()).toHaveAttribute("data-status-kind", "working");
  });
});

describe("environment vignette", () => {
  it("fills the real usage meters under the branch and its changes", () => {
    const { container } = render(<EnvironmentVignette playing />);
    const meters = (): string[] => [...container.querySelectorAll(".chat-details-meter")].map((meter) => (
      `${meter.querySelector(".chat-details-row-label")!.textContent}: ${meter.querySelector(".chat-details-meter-value")!.textContent}`
    ));

    expect(texts(container, ".chat-details-row-label").slice(0, 4)).toEqual(["storefront", "main", "Changes", "Add action"]);
    expect(meters()).toEqual([]);

    advanceTo(ENVIRONMENT_TIMELINE, "early");
    expect(meters()).toEqual(["Session: 94% left", "Weekly: 97% left", "Context: 91% left"]);

    advanceTo(ENVIRONMENT_TIMELINE, "late", "early");
    expect(meters()).toEqual(["Session: 62% left", "Weekly: 89% left", "Context: 42% left"]);
    expect(container.querySelector<HTMLElement>(".chat-details-meter-bar > i")!.style.getPropertyValue("--meter-value")).toBe("42%");
    expect(container.querySelector("[data-chat-details-compact]")).toHaveAccessibleName("Compact context");
  });
});

describe("settings vignette", () => {
  it("types into the real search and the list narrows to matching settings", () => {
    const { container } = render(<SettingsVignette playing />);
    const input = container.querySelector<HTMLInputElement>(".settings-search-input")!;

    expect(input.value).toBe("");
    expect(texts(container, ".settings-index-label")).toEqual(SETTINGS_INDEX_GROUPS.flat().map(([, label]) => label));

    advanceTo(SETTINGS_TIMELINE, "results");
    expect(input.value).toBe("sound");
    expect(container.querySelectorAll(".settings-index-row")).toHaveLength(0);
    const results = texts(container, '.settings-search-results [role="option"]');
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((title) => /sound/iu.test(title))).toBe(true);

    act(() => { vi.advanceTimersByTime(SETTINGS_TIMELINE.scenes.at(-2)![1]); });
    expect(input.value).toBe("");
    expect(container.querySelectorAll(".settings-index-row").length).toBeGreaterThan(0);
  });

  it("lists the categories the Settings page lists, in its order and with its icons", () => {
    const real = SETTINGS_SECTION_GROUPS.map((group) => group.map(({ icon, label }) => [icon, label]));
    const shown = SETTINGS_INDEX_GROUPS.map((group) => group.map(([icon, label]) => [icon, label]));

    expect(shown).toEqual(real.slice(0, shown.length));
  });

  it("words each value as the Settings page words it", () => {
    const context = {
      settings: {
        theme: "system",
        colorTheme: COLOR_THEME_OPTIONS[0]!.id,
        desktopNotifications: true,
        notifyOnlyInBackground: false,
        completionSound: { enabled: true },
        keybindings: DEFAULT_APP_KEYBINDINGS,
      },
      customAgents: [],
      regularProjects: [{}, {}, {}],
    } as unknown as SettingsSummaryContext;
    const shown = new Map(SETTINGS_INDEX_GROUPS.flat().map(([, label, summary]) => [label, summary]));

    for (const label of ["Appearance", "Notifications", "Keyboard", "Custom agents", "Projects"]) {
      const definition = SETTINGS_SECTION_GROUPS.flat().find((section) => section.label === label)!;
      expect(shown.get(label), label).toBe(definition.summary(context));
    }
    expect(shown.get("Agents")).toMatch(/^\d+ providers ready$/u);
    expect(shown.get("Chats")).not.toBe("");
  });
});
