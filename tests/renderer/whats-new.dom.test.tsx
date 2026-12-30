import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WhatsNew, type WhatsNewProps } from "../../src/renderer/src/components/whats-new/WhatsNew";
import {
  RELEASE_SHOWCASES,
  type ReleaseShowcase,
} from "../../src/renderer/src/components/whats-new/releases";
import { whatsNewOffers, type WhatsNewWorkspace } from "../../src/renderer/src/components/whats-new/actions";
import type { AppSnapshot } from "../../src/shared/contracts";
import { compareReleaseVersions, RELEASE_HIGHLIGHT_VERSIONS } from "../../src/shared/release-highlights";

const release = RELEASE_SHOWCASES[0]!;
const panelTitles = [release.headline, ...release.highlights.map(({ title }) => title), "Also in this release"];
const total = panelTitles.length;
const releasePages = RELEASE_SHOWCASES.map(({ version }) => ({ version, url: `https://example.test/${version}` }));
let reducedMotion = false;

function workspace(snapshot: Partial<AppSnapshot> | null = null): WhatsNewWorkspace {
  return {
    snapshot: snapshot && { conversations: [], projects: [], activeConversationId: null, ...snapshot } as AppSnapshot,
    online: snapshot !== null,
    onOpenSettings: vi.fn(),
  };
}

function renderDialog(overrides: Partial<WhatsNewProps> = {}) {
  const props = {
    productName: "Inertia",
    releasePages,
    workspace: workspace(),
    onClose: vi.fn(),
    onAction: vi.fn(),
    onOpenPage: vi.fn(),
    ...overrides,
  };
  const view = render(
    <>
      <button type="button">Opener</button>
      <WhatsNew {...props} />
    </>,
  );
  return { ...view, props, dialog: screen.getByRole("dialog") };
}

function button(name: string | RegExp): HTMLElement {
  return screen.getByRole("button", { name });
}

function expectPanel(index: number): void {
  const title = panelTitles[index]!;
  expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(`${index + 1} of ${total}: ${title}`);
  const steps = within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button");
  expect(steps.map((step) => step.getAttribute("aria-current"))).toEqual(
    panelTitles.map((_title, panelIndex) => (panelIndex === index ? "step" : null)),
  );
  expect(steps.map((step) => step.getAttribute("aria-label"))).toEqual(
    panelTitles.map((panelTitle, panelIndex) => `${panelTitle}, ${panelIndex + 1} of ${total}`),
  );
}

function showcase(version: string, headline: string): ReleaseShowcase {
  return { ...release, version, headline };
}

beforeEach(() => {
  reducedMotion = false;
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: reducedMotion,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("What’s new", () => {
  it("opens as a labelled modal on the opening panel with focus on the way forward", () => {
    const { dialog } = renderDialog();

    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName(release.headline);
    expect(dialog).toHaveAccessibleDescription(release.summary);
    expect(within(dialog).getByText(`What’s new in Inertia ${release.version}`)).toBeInTheDocument();
    expect(button("Take a look")).toHaveFocus();
    expect(button("Skip")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "In this release" })).getAllByRole("button")
      .map((item) => item.textContent)).toEqual(release.highlights.map(({ title }) => title));
    expectPanel(0);
  });

  it("names the Canary build in its heading", () => {
    renderDialog({ productName: "Inertia Canary" });
    expect(screen.getByText(`What’s new in Inertia Canary ${release.version}`)).toBeInTheDocument();
  });

  it("walks every panel forward and back with progress in step and Skip always in reach", () => {
    const { props } = renderDialog();

    for (let index = 1; index < total; index += 1) {
      fireEvent.click(button(index === 1 ? "Take a look" : "Next"));
      expectPanel(index);
      expect(button(index === total - 1 ? "Close" : "Skip")).toBeVisible();
    }
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    for (let index = total - 2; index >= 0; index -= 1) {
      fireEvent.click(button("Back"));
      expectPanel(index);
    }
    expect(button("Take a look")).toHaveFocus();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("shows each highlight with its copy and an inert miniature", () => {
    const { dialog } = renderDialog();

    release.highlights.forEach((highlight, index) => {
      fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button")[index + 1]!);
      expect(dialog).toHaveAccessibleName(highlight.title);
      expect(dialog).toHaveAccessibleDescription(highlight.body);
      const panel = dialog.querySelector<HTMLElement>(`[data-panel="${highlight.id}"]:not(.is-leaving)`)!;
      for (const point of highlight.points) expect(within(panel).getByText(point)).toBeInTheDocument();
      const stage = panel.querySelector(".vg-stage")!;
      expect(stage).toHaveAttribute("aria-hidden", "true");
      expect(stage).toHaveAttribute("inert");
    });
  });

  it("jumps straight to a highlight from the opening list", () => {
    renderDialog();
    fireEvent.click(button(release.highlights[2]!.title));
    expectPanel(3);
  });

  it("shows both updates together and keeps navigation and release links on the chosen update", () => {
    const { dialog, props } = renderDialog();
    const previous = RELEASE_SHOWCASES.find(({ version }) => version === release.recapVersion)!;
    const recap = within(screen.getByRole("list", { name: `Previous release ${previous.version}` }));
    expect(recap.getAllByRole("button").map((item) => item.textContent))
      .toEqual(previous.highlights.map(({ title }) => title));
    const last = previous.highlights.at(-1)!;
    fireEvent.click(recap.getByRole("button", { name: last.title }));
    expect(dialog).toHaveAccessibleName(last.title);
    expect(button("Next")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(`${previous.highlights.length + 1} of ${previous.highlights.length + 2}`);
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    fireEvent.click(button("Read the full release notes"));
    expect(props.onOpenPage).toHaveBeenCalledExactlyOnceWith(`https://example.test/${previous.version}`);
    expect(button(`Back to what’s new in ${release.version}`)).toBeVisible();
    fireEvent.click(button("All changes"));
    expectPanel(0);
    expect(button("Take a look")).toHaveFocus();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("keeps a standalone opening when the recap is unavailable", () => {
    renderDialog({ releases: [release] });
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "All changes" })).toBeNull();
    fireEvent.click(button("Take a look"));
    expectPanel(1);
  });

  it("moves with the arrow keys and stops at both ends", () => {
    const { dialog, props } = renderDialog();

    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expectPanel(0);
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expectPanel(2);
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expectPanel(1);
    for (let press = 0; press < total + 2; press += 1) fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expectPanel(total - 1);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("removes the panel it left once its exit has played", () => {
    vi.useFakeTimers();
    const { dialog } = renderDialog();

    fireEvent.click(button("Take a look"));
    const leaving = dialog.querySelector(".whats-new-panel.is-leaving")!;
    expect(leaving).toHaveAttribute("data-panel", "opening");
    expect(leaving).toHaveAttribute("aria-hidden", "true");
    expect(leaving).toHaveAttribute("inert");
    expect(dialog.querySelectorAll(".whats-new-panel")).toHaveLength(2);

    act(() => { vi.advanceTimersByTime(220); });
    expect(dialog.querySelectorAll(".whats-new-panel")).toHaveLength(1);
    expect(dialog.querySelector(".whats-new-panel")).toHaveAttribute("data-panel", release.highlights[0]!.id);
  });

  it.each([
    ["Escape", (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: "Escape" })],
    ["Skip", () => fireEvent.click(button("Skip"))],
  ])("closes with %s from any panel and returns focus to where it came from", (_label, dismiss) => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { dialog, props } = renderDialog();
    fireEvent.click(button("Take a look"));
    fireEvent.click(button("Next"));

    dismiss(dialog);

    expect(props.onClose).toHaveBeenCalledOnce();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("finishes from the last panel with Done", () => {
    const { props } = renderDialog();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button").at(-1)!);

    expect(button("Done")).toHaveFocus();
    fireEvent.click(button("Done"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("keeps Tab inside the dialog", () => {
    const { dialog } = renderDialog();
    const first = button("Skip");
    const last = button("Take a look");

    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("button", { name: "Opener" })).not.toHaveFocus();
  });

  it("names the open chat in the group action and hands the action over on click", () => {
    const open = { id: "open", title: "Fix the login redirect", archivedAt: null, settledAt: null };
    const { props } = renderDialog({
      workspace: workspace({ conversations: [open], activeConversationId: "open" } as Partial<AppSnapshot>),
    });
    fireEvent.click(button(release.highlights.find(({ action }) => action === "create-group")!.title));
    fireEvent.click(button("Start a group with “Fix the login redirect”"));

    expect(props.onAction).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("says how to start a group when the open chat cannot start one", () => {
    renderDialog({ workspace: workspace({}) });
    fireEvent.click(button(release.highlights.find(({ action }) => action === "create-group")!.title));

    expect(screen.queryByRole("button", { name: /^Start a group/u })).toBeNull();
    expect(screen.getByText(
      "To start a group, right-click a chat in the sidebar and choose Add to group, then New group.",
    )).toBeInTheDocument();
  });

  it("links the closing panel to the full release notes", () => {
    const { props } = renderDialog();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button").at(-1)!);

    for (const line of release.also) expect(screen.getByText(line)).toBeInTheDocument();
    fireEvent.click(button("Read the full release notes"));
    expect(props.onOpenPage).toHaveBeenCalledExactlyOnceWith(`https://example.test/${release.version}`);
  });

  it("leaves the release notes link out when the release page is unknown", () => {
    renderDialog({ releasePages: [] });
    fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button").at(-1)!);
    expect(screen.queryByRole("button", { name: "Read the full release notes" })).toBeNull();
  });

  it("opens the newest release and keeps earlier ones one step away", () => {
    const releases = [showcase("9.2.0", "Newest"), showcase("9.1.0", "Earlier")];
    const { dialog } = renderDialog({ releases });
    expect(dialog).toHaveAccessibleName("Newest");
    expect(screen.getByText("What’s new in Inertia 9.2.0")).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole("navigation", { name: "Panels" })).getAllByRole("button").at(-1)!);
    fireEvent.click(button("See what was new in 9.1.0"));

    expect(dialog).toHaveAccessibleName("Earlier");
    expect(screen.getByText("What’s new in Inertia 9.1.0")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(`1 of ${total}: Earlier`);
    expect(button("Take a look")).toHaveFocus();
    expect(dialog.querySelectorAll(".whats-new-panel")).toHaveLength(1);
  });

  it("starts on the requested release and falls back to the newest for an unknown one", () => {
    const releases = [showcase("9.2.0", "Newest"), showcase("9.1.0", "Earlier")];
    const first = renderDialog({ releases, initialVersion: "9.1.0" });
    expect(first.dialog).toHaveAccessibleName("Earlier");
    first.unmount();

    expect(renderDialog({ releases, initialVersion: "1.0.0" }).dialog).toHaveAccessibleName("Newest");
  });
});

describe("What’s new content", () => {
  it("has one showcase per registered release, newest first", () => {
    expect(RELEASE_SHOWCASES.map(({ version }) => version)).toEqual(
      [...RELEASE_HIGHLIGHT_VERSIONS].sort((left, right) => compareReleaseVersions(right, left)),
    );
  });

  it("keeps every panel complete, distinct and wired to a known action", () => {
    for (const showcased of RELEASE_SHOWCASES) {
      const ids = showcased.highlights.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).not.toContain("opening");
      expect(ids).not.toContain("closing");
      expect(showcased.highlights.length).toBeGreaterThan(0);
      expect(showcased.also.length).toBeGreaterThan(0);
      for (const highlight of showcased.highlights) {
        expect(highlight.title.trim()).not.toBe("");
        expect(highlight.body.trim()).not.toBe("");
        if (highlight.action) expect(Object.keys(whatsNewOffers(workspace(), 0))).toContain(highlight.action);
      }
    }
  });

  it("stays plain: short, without exclamation marks or straight quotes", () => {
    for (const showcased of RELEASE_SHOWCASES) {
      const copy = [
        showcased.headline,
        showcased.summary,
        ...showcased.also,
        ...showcased.highlights.flatMap(({ title, body, points }) => [title, body, ...points]),
      ];
      for (const text of copy) {
        expect(text).not.toMatch(/[!'"]/u);
        expect(text.length).toBeLessThanOrEqual(180);
      }
    }
  });
});
