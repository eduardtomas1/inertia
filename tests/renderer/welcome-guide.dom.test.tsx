import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WelcomeGuide } from "../../src/renderer/src/components/welcome-guide/WelcomeGuide";
import { WelcomeGuideHost } from "../../src/renderer/src/components/WelcomeGuideHost";
import { closeHelpGuide, openHelpGuide } from "../../src/renderer/src/utils/helpGuide";
import {
  closeWelcomeGuide,
  openWelcomeGuide,
  WELCOME_GUIDE_STORAGE_KEY,
} from "../../src/renderer/src/utils/welcomeGuide";
import type { AppSnapshot, ProviderInfo } from "../../src/shared/contracts";

function provider(
  id: string,
  label: string,
  overrides: Partial<ProviderInfo> = {},
): ProviderInfo {
  return {
    id,
    label,
    command: id,
    available: true,
    version: "1.0.0",
    installState: "installed",
    authState: "authenticated",
    canRun: true,
    statusMessage: null,
    models: [],
    rateLimits: [],
    ...overrides,
  } as unknown as ProviderInfo;
}

const providers = [
  provider("codex", "Codex"),
  provider("claude", "Claude", { canRun: false, authState: "unauthenticated" }),
  provider("antigravity", "Antigravity", {
    canRun: false,
    installState: "not-installed",
    authState: "unknown",
  }),
];
const shortcuts = [
  { keys: "⌘K", label: "Search" },
  { keys: "⌘N", label: "New chat" },
];

function renderGuide() {
  const props = {
    providers,
    shortcuts,
    onClose: vi.fn(),
    onOpenProviderSetup: vi.fn(),
    onAddProject: vi.fn(),
  };
  return { ...props, ...render(<WelcomeGuide {...props} />) };
}

function snapshot(projectCount: number): AppSnapshot {
  return {
    projects: Array.from({ length: projectCount }, (_, index) => ({ id: `project-${index}` })),
    providers,
  } as unknown as AppSnapshot;
}

function hostProps(overrides: Partial<Parameters<typeof WelcomeGuideHost>[0]> = {}) {
  return {
    snapshot: snapshot(0),
    blocked: false,
    existingProfile: false,
    shortcuts,
    onOpenProviderSetup: vi.fn(),
    onAddProject: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.removeItem(WELCOME_GUIDE_STORAGE_KEY);
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
});

afterEach(() => {
  act(() => closeWelcomeGuide());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WelcomeGuide", () => {
  it("walks the four steps with labelled next actions and a progress readout", () => {
    const guide = renderGuide();
    const dialog = screen.getByRole("dialog", { name: "Welcome guide" });
    const progress = screen.getByRole("progressbar", { name: "Guide progress" });

    expect(within(dialog).getByRole("heading", { name: "Welcome to Inertia" })).toBeVisible();
    expect(within(dialog).getAllByRole("listitem").map((tile) => tile.querySelector("strong")?.textContent))
      .toEqual(["Follow every agent", "Work side by side", "Review, then ship"]);
    expect(dialog.querySelectorAll('.welcome-demo[aria-hidden="true"]')).toHaveLength(3);
    expect([...dialog.querySelectorAll(".welcome-demo.is-compact > .d-stage")].map((stage) => stage.className))
      .toEqual(["d-stage is-work", "d-stage is-split", "d-stage is-ship"]);
    expect(screen.getByRole("button", { name: "Take the tour" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Take the tour" })).toHaveClass("primary-button");
    expect(progress).toHaveAttribute("aria-valuetext", "Step 1 of 4: Welcome");
    expect(dialog.querySelectorAll(".welcome-guide-tiles > li > small, .welcome-guide-hero p, .welcome-guide-count")).toHaveLength(0);
    expect(dialog).not.toHaveTextContent("Step 1 of 4");

    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    expect(screen.getByRole("heading", { name: "How it works" })).toBeVisible();
    expect(progress).toHaveAttribute("aria-valuenow", "2");
    expect(screen.getByRole("button", { name: "Connect an agent" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Welcome to Inertia" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect an agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "You're ready to start" })).toBeVisible();
    expect(screen.queryByText(/to open your first chat/u)).toBeNull();
    expect(screen.queryByText("You can replay this guide from Settings.")).toBeNull();
    expect(screen.getByRole("button", { name: "Add a project" })).toHaveClass("secondary-button");
    expect(dialog.querySelector(".welcome-guide-check")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Start using Inertia" }));
    expect(guide.onClose).toHaveBeenCalledOnce();
  });

  it("crossfades steps so the body is never empty", async () => {
    renderGuide();
    const dialog = screen.getByRole("dialog", { name: "Welcome guide" });
    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));

    const steps = [...dialog.querySelectorAll(".welcome-guide-body > .welcome-guide-step")];
    expect(steps.map((step) => [step.getAttribute("data-step"), step.classList.contains("is-leaving")]))
      .toEqual([["welcome", true], ["tour", false]]);
    expect(steps[0]).toHaveAttribute("aria-hidden", "true");
    expect(steps[0]).toHaveAttribute("inert");
    expect(document.getElementById(dialog.getAttribute("aria-describedby")!)).toHaveTextContent("How it works");
    expect(dialog.querySelectorAll(`[id="${dialog.getAttribute("aria-describedby")}"]`)).toHaveLength(1);

    await waitFor(() => expect(dialog.querySelectorAll(".welcome-guide-step")).toHaveLength(1));
    expect(dialog.querySelector(".welcome-guide-step")).toHaveAttribute("data-step", "tour");
  });

  it("moves with the arrow keys, advances on Enter and closes on Escape", () => {
    const guide = renderGuide();
    fireEvent.keyDown(screen.getByRole("button", { name: "Take the tour" }), { key: "ArrowRight" });
    expect(screen.getByRole("heading", { name: "How it works" })).toBeVisible();

    fireEvent.keyDown(screen.getByRole("button", { name: "Connect an agent" }), { key: "ArrowLeft" });
    expect(screen.getByRole("heading", { name: "Welcome to Inertia" })).toBeVisible();

    const dialog = screen.getByRole("dialog", { name: "Welcome guide" });
    dialog.focus();
    fireEvent.keyDown(dialog, { key: "Enter" });
    expect(screen.getByRole("heading", { name: "How it works" })).toBeVisible();

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(guide.onClose).toHaveBeenCalledOnce();
  });

  it("switches tour demos with up and down without leaving the step", () => {
    renderGuide();
    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    const first = screen.getByRole("tab", { name: "Split view" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Drag a chat onto the workspace to split it");
    const box = screen.getByRole("tabpanel").querySelector('.welcome-demo[aria-hidden="true"]');
    expect(box?.querySelector(".d-stage.is-split")).not.toBeNull();

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const work = screen.getByRole("tab", { name: "Sidebar" });
    expect(work).toHaveAttribute("aria-selected", "true");
    expect(work).toHaveFocus();
    expect(screen.getByRole("tabpanel").querySelector(".welcome-demo")).toBe(box);
    expect([...box!.children].map((stage) => stage.className))
      .toEqual(["d-stage is-split is-leaving", "d-stage is-work"]);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("The sidebar lists chats under Needs you, Idle and Working");
    const list = box!.querySelector(".d-stage.is-work > .d-work")!;
    expect(list).toHaveAttribute("inert");
    expect([...list.querySelectorAll(".work-thread-section > h2")].map((heading) => heading.textContent))
      .toEqual(["Needs you2", "Idle1", "Working1"]);
    expect([...list.querySelectorAll(".activity-thread")].map((row) => [
      row.getAttribute("data-work-section"),
      row.querySelector(".activity-thread-title")?.textContent,
      row.querySelector(".activity-thread-context-text")?.textContent,
    ])).toEqual([
      ["needs-you", "Fix the sign-in redirect", "git push origin fix/sign-in-redirect"],
      ["needs-you", "Draft the pricing page", "Which plan should the page lead with?"],
      ["idle", "Tidy the changelog", "Handbook"],
      ["working", "Test on a phone", "Mobile app"],
    ]);
    expect(list.querySelectorAll(".activity-thread-dot [data-work-status]")).toHaveLength(3);
    expect(list).not.toHaveTextContent(/Working ·|Completed/u);

    fireEvent.keyDown(work, { key: "ArrowRight" });
    expect(screen.getByRole("heading", { name: "How it works" })).toBeVisible();

    fireEvent.keyDown(work, { key: "ArrowUp" });
    fireEvent.keyDown(screen.getByRole("tab", { name: "Split view" }), { key: "ArrowUp" });
    expect(screen.getByRole("tab", { name: "Shortcuts" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel"))
      .toHaveTextContent("Press ⌘K to search everything and ⌘N for a new chat.");
    expect([...screen.getByRole("tabpanel").querySelectorAll(".d-key kbd")].map((key) => key.textContent))
      .toEqual(["⌘K", "⌘N"]);
  });

  it("shows each agent's readiness and routes setup to its provider", () => {
    const guide = renderGuide();
    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect an agent" }));

    const agents = within(screen.getByRole("list", { name: "Agents on this computer" }))
      .getAllByRole("listitem");
    expect(agents.map((agent) => agent.textContent)).toEqual([
      "CodexReady",
      "ClaudeSign in neededSet up",
      "AntigravityNot installedSet up",
    ]);
    expect(screen.getByText("1 of 3 ready", { exact: true })).toBeVisible();
    expect(screen.getByText("Each provider keeps its own sign-in.", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: "Set up Claude" })).toHaveClass("secondary-button");

    fireEvent.click(screen.getByRole("button", { name: "Set up Claude" }));
    expect(guide.onOpenProviderSetup).toHaveBeenCalledWith("claude");
  });

  it("opens project import from the last step", () => {
    const guide = renderGuide();
    for (const name of ["Take the tour", "Connect an agent", "Continue"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    fireEvent.click(screen.getByRole("button", { name: /Add a project/ }));
    expect(guide.onAddProject).toHaveBeenCalledOnce();
  });

  it("traps focus inside the dialog and restores it when closed", () => {
    const outside = document.createElement("button");
    outside.textContent = "Before";
    document.body.append(outside);
    outside.focus();
    vi.spyOn(HTMLElement.prototype, "getClientRects")
      .mockReturnValue([{}] as unknown as DOMRectList);

    const guide = renderGuide();
    const primary = screen.getByRole("button", { name: "Take the tour" });
    expect(primary).toHaveFocus();
    fireEvent.keyDown(primary, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Skip" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "Skip" }), { key: "Tab", shiftKey: true });
    expect(primary).toHaveFocus();

    guide.unmount();
    expect(outside).toHaveFocus();
    outside.remove();
  });
});

describe("WelcomeGuideHost", () => {
  it("opens once on a fresh install and remembers Skip", async () => {
    const props = hostProps();
    const view = render(<WelcomeGuideHost {...props} />);
    const dialog = await screen.findByRole("dialog", { name: "Welcome guide" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Skip" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.localStorage.getItem(WELCOME_GUIDE_STORAGE_KEY)).not.toBeNull();
    view.rerender(<WelcomeGuideHost {...props} snapshot={snapshot(0)} blocked />);
    view.rerender(<WelcomeGuideHost {...props} snapshot={snapshot(0)} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not count the folder for chats without a project as a user project", async () => {
    const onlyScratch = {
      ...snapshot(0),
      projects: [{ id: "scratch", workspaceKind: "scratch" }],
    } as unknown as AppSnapshot;
    render(<WelcomeGuideHost {...hostProps({ snapshot: onlyScratch })} />);
    expect(await screen.findByRole("dialog", { name: "Welcome guide" })).toBeVisible();
  });

  it("stays out of the way for existing and recovered profiles", async () => {
    const view = render(<WelcomeGuideHost {...hostProps({ snapshot: null })} />);
    expect(window.localStorage.getItem(WELCOME_GUIDE_STORAGE_KEY)).toBeNull();

    view.rerender(<WelcomeGuideHost {...hostProps({ snapshot: snapshot(2) })} />);
    expect(window.localStorage.getItem(WELCOME_GUIDE_STORAGE_KEY)).not.toBeNull();

    window.localStorage.removeItem(WELCOME_GUIDE_STORAGE_KEY);
    view.rerender(<WelcomeGuideHost {...hostProps({ existingProfile: true })} />);
    expect(window.localStorage.getItem(WELCOME_GUIDE_STORAGE_KEY)).not.toBeNull();
    await act(async () => undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("waits for other startup dialogs before opening", async () => {
    const view = render(<WelcomeGuideHost {...hostProps({ blocked: true })} />);
    await act(async () => undefined);
    expect(screen.queryByRole("dialog")).toBeNull();

    view.rerender(<WelcomeGuideHost {...hostProps()} />);
    expect(await screen.findByRole("dialog", { name: "Welcome guide" })).toBeVisible();
  });

  it("waits for Help to close before opening", async () => {
    act(() => openHelpGuide());
    try {
      render(<WelcomeGuideHost {...hostProps()} />);
      await act(async () => undefined);
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      act(() => closeHelpGuide());
    }
    expect(await screen.findByRole("dialog", { name: "Welcome guide" })).toBeVisible();
  });

  it("replays from settings and closes into provider setup", async () => {
    window.localStorage.setItem(WELCOME_GUIDE_STORAGE_KEY, "seen");
    const props = hostProps({ snapshot: snapshot(1) });
    render(<WelcomeGuideHost {...props} />);
    await act(async () => undefined);
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => openWelcomeGuide());
    await screen.findByRole("dialog", { name: "Welcome guide" });
    fireEvent.click(screen.getByRole("button", { name: "Take the tour" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect an agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Set up Claude" }));

    expect(props.onOpenProviderSetup).toHaveBeenCalledWith("claude");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
