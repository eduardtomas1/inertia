import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PROFILE_PILL_EXIT_MS,
  PROFILE_PILL_HOLD_MS,
  ProfileChipRow,
  ProfileLabelPill,
} from "../../src/renderer/src/components/sidebar/ProfileChipRow";
import type { ProfileActions } from "../../src/renderer/src/components/sidebar/profilePresentation";
import type { ProfileStatusRollup } from "../../src/renderer/src/utils/profileStatus";
import { requestInSidebar, SIDEBAR_REQUEST_LIFETIME_MS } from "../../src/renderer/src/utils/sidebarRequests";
import {
  ALL_PROJECTS,
  resolveWorkScope,
  type WorkScopeSelection,
} from "../../src/renderer/src/utils/workScope";
import type { Project } from "../../src/shared/contracts";
import { PROJECT_COLOR_NAMES, PROJECT_COLOR_PALETTE } from "../../src/shared/project-colors";
import { MAX_PROJECT_PROFILES, type ProjectProfile } from "../../src/shared/project-profiles";
import { profile } from "./work-scope-fixtures";

const studio = "11111111-1111-4111-8111-111111111111";
const site = "22222222-2222-4222-8222-222222222222";
const scratch = "33333333-3333-4333-8333-333333333333";
const projects = [
  { id: studio, name: "Studio", path: "/work/studio" },
  { id: site, name: "Site", path: "/work/site", preferences: { pinned: true } },
  { id: scratch, name: "Chats", path: "/work/chats", workspaceKind: "scratch" },
] as Project[];
const work = profile("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Work", [studio], { color: "teal" });
const personal = profile("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "personal", [site], { color: "pink", position: 1 });
const stamp = "2026-10-12T07:00:00.000Z";

function rollup(overrides: Partial<ProfileStatusRollup>): ProfileStatusRollup {
  return { approval: 0, input: 0, failed: 0, working: 0, unread: 0, ...overrides };
}

function mount(options: {
  profiles?: ProjectProfile[];
  selection?: WorkScopeSelection;
  rollups?: ReadonlyMap<string, ProfileStatusRollup>;
  disabled?: boolean;
} = {}) {
  const spies = { create: vi.fn(), update: vi.fn(), remove: vi.fn(), reorder: vi.fn(), select: vi.fn() };
  function Harness() {
    const [profiles, setProfiles] = useState(options.profiles ?? [work, personal]);
    const [selection, setSelection] = useState(options.selection ?? ALL_PROJECTS);
    const scope = resolveWorkScope(selection, projects, profiles);
    const actions: ProfileActions = {
      create: (id, draft) => {
        spies.create(id, draft);
        setProfiles((current) => [...current, { ...draft, id, position: current.length, createdAt: stamp, updatedAt: stamp }]);
      },
      update: (id, update) => {
        spies.update(id, update);
        setProfiles((current) => current.map((entry) => entry.id === id ? { ...entry, ...update } : entry));
      },
      remove: (id) => {
        spies.remove(id);
        setProfiles((current) => current.filter((entry) => entry.id !== id));
      },
      reorder: (ids) => {
        spies.reorder(ids);
        setProfiles((current) => ids.map((id, position) => ({ ...current.find((entry) => entry.id === id)!, position })));
      },
    };
    return (
      <div className="sidebar">
        <ProfileLabelPill scope={scope} />
        <ProfileChipRow
          scope={scope}
          profiles={profiles}
          projects={projects}
          rollups={options.rollups ?? new Map()}
          disabled={options.disabled ?? false}
          shortcutLabel={(index) => `⌃${index + 1}`}
          actions={actions}
          onSelect={(next) => {
            spies.select(next);
            setSelection(next);
          }}
        />
      </div>
    );
  }
  return { ...render(<Harness />), spies };
}

const chip = (name: string): HTMLElement => within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("button", { name });
const pressed = (): string[] => within(screen.getByRole("toolbar", { name: "Profiles" }))
  .getAllByRole("button", { pressed: true }).map((button) => button.getAttribute("aria-label") ?? "");
const editor = (name: string): Promise<HTMLElement> => screen.findByRole("dialog", { name: `Edit profile ${name}` });

afterEach(() => {
  vi.useRealTimers();
});

describe("profile chips", () => {
  it("lists all projects, each profile by its initial in its colour, and the add button", () => {
    mount();
    const row = screen.getByRole("toolbar", { name: "Profiles" });
    expect(within(row).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
      .toEqual(["All projects", "Work", "personal", "New profile"]);
    expect(chip("Work")).toHaveTextContent("W");
    expect(chip("personal")).toHaveTextContent("P");
    expect(chip("Work")).toHaveClass("has-project-tint");
    expect(chip("Work").style.getPropertyValue("--project-tint-light")).toBe(PROJECT_COLOR_PALETTE.teal.light);
    expect(chip("Work").style.getPropertyValue("--project-tint-dark")).toBe(PROJECT_COLOR_PALETTE.teal.dark);
    expect(pressed()).toEqual(["All projects"]);
    expect(chip("All projects")).toHaveClass("is-active");
  });

  it("switches on click, keeps exactly one chip active and announces the change", () => {
    const { spies } = mount();
    const status = within(screen.getByRole("toolbar", { name: "Profiles" })).getByRole("status");
    expect(status).toHaveTextContent("Showing all projects");
    expect(status).toHaveAttribute("aria-live", "polite");
    fireEvent.click(chip("Work"));
    expect(spies.select).toHaveBeenCalledExactlyOnceWith({ kind: "profile", profileId: work.id });
    expect(pressed()).toEqual(["Work"]);
    expect(status).toHaveTextContent("Showing Work");
    fireEvent.click(chip("Work"));
    expect(spies.select).toHaveBeenCalledOnce();
    fireEvent.click(chip("All projects"));
    expect(pressed()).toEqual(["All projects"]);
    expect(status).toHaveTextContent("Showing all projects");
  });

  it("marks inactive chips with the most pressing state of their chats and says so in the tooltip", () => {
    mount({
      selection: { kind: "profile", profileId: personal.id },
      rollups: new Map([
        [studio, rollup({ approval: 1, working: 2 })],
        [site, rollup({ failed: 1 })],
      ]),
    });
    expect(chip("Work")).toHaveAttribute("data-profile-signal", "approval");
    expect(chip("Work").querySelector(".profile-chip-dot")).not.toBeNull();
    expect(chip("Work")).toHaveAccessibleDescription("Work · 1 needs you · 2 working ⌃2");
    expect(chip("All projects")).toHaveAttribute("data-profile-signal", "approval");
    expect(chip("All projects")).toHaveAccessibleDescription("All projects · 1 needs you · 1 failed · 2 working ⌃1");
    expect(chip("personal")).not.toHaveAttribute("data-profile-signal");
    expect(chip("personal").querySelector(".profile-chip-dot")).toBeNull();
    expect(chip("personal")).toHaveAccessibleDescription("personal · Double-click or right-click to edit ⌃3");
  });

  it("moves focus along the row with the arrow keys and keeps one tab stop", () => {
    mount({ selection: { kind: "profile", profileId: work.id } });
    const row = screen.getByRole("toolbar", { name: "Profiles" });
    expect(within(row).getAllByRole("button").filter((button) => button.tabIndex === 0)).toEqual([chip("Work")]);
    chip("Work").focus();
    fireEvent.keyDown(chip("Work"), { key: "ArrowRight" });
    expect(chip("personal")).toHaveFocus();
    fireEvent.keyDown(chip("personal"), { key: "End" });
    expect(chip("New profile")).toHaveFocus();
    fireEvent.keyDown(chip("New profile"), { key: "ArrowRight" });
    expect(chip("All projects")).toHaveFocus();
    fireEvent.keyDown(chip("All projects"), { key: "ArrowLeft" });
    expect(chip("New profile")).toHaveFocus();
    fireEvent.keyDown(chip("New profile"), { key: "Home" });
    expect(chip("All projects")).toHaveFocus();
    fireEvent.keyDown(chip("All projects"), { key: "ArrowRight", metaKey: true, altKey: true });
    expect(chip("All projects")).toHaveFocus();
  });

  it("shows a single chosen project as a temporary chip and seeds a new profile with it", async () => {
    const { spies } = mount({ selection: { kind: "project", projectId: studio } });
    expect(pressed()).toEqual(["Studio"]);
    expect(chip("Studio")).toHaveAccessibleDescription("Studio · Only this project ⌃4");
    fireEvent.click(chip("New profile"));
    expect(spies.create).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^[0-9a-f-]{36}$/u),
      { name: "Profile 1", color: "red", projectIds: [studio] },
    );
    expect(await editor("Profile 1")).toBeInTheDocument();
    expect(pressed()).toEqual(["Profile 1"]);
    expect(screen.queryByRole("button", { name: "Studio" })).toBeNull();
  });

  it("stops adding at the limit and explains why", () => {
    const { spies } = mount({
      profiles: Array.from({ length: MAX_PROJECT_PROFILES }, (_, index) => profile(`id-${index}`, `Profile ${index + 1}`, [], { position: index })),
    });
    const add = chip("New profile");
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add).toHaveAccessibleDescription("Profiles are limited to 24");
    fireEvent.click(add);
    expect(spies.create).not.toHaveBeenCalled();
  });

  it("runs a request from outside the sidebar as the add button does", async () => {
    const { spies } = mount();
    act(() => requestInSidebar({ kind: "new-profile" }));
    expect(spies.create).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^[0-9a-f-]{36}$/u),
      { name: "Profile 1", color: "red", projectIds: [] },
    );
    expect(await editor("Profile 1")).toBeInTheDocument();
    expect(pressed()).toEqual(["Profile 1"]);
  });

  it("leaves that request alone at the limit and while the app cannot save changes", () => {
    const full = mount({
      profiles: Array.from({ length: MAX_PROJECT_PROFILES }, (_, index) => profile(`id-${index}`, `Profile ${index + 1}`, [], { position: index })),
    });
    act(() => requestInSidebar({ kind: "new-profile" }));
    expect(full.spies.create).not.toHaveBeenCalled();
    full.unmount();
    const offline = mount({ disabled: true });
    expect(offline.spies.create).not.toHaveBeenCalled();
    offline.unmount();

    const now = vi.spyOn(performance, "now").mockReturnValue(performance.now() + SIDEBAR_REQUEST_LIFETIME_MS + 1);
    expect(mount().spies.create).not.toHaveBeenCalled();
    now.mockRestore();
  });

  it("offers no editing while the app cannot save changes", () => {
    mount({ disabled: true, selection: { kind: "profile", profileId: work.id } });
    expect(chip("New profile")).toBeDisabled();
    fireEvent.doubleClick(chip("Work"));
    fireEvent.contextMenu(chip("Work"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chip("Work")).toHaveAccessibleDescription("⌃2");
    fireEvent.click(chip("personal"));
    expect(pressed()).toEqual(["personal"]);
  });
});

describe("profile editor", () => {
  it("creates a profile, makes it active and opens its editor on the name", async () => {
    const { spies } = mount();
    fireEvent.click(chip("New profile"));
    expect(spies.create).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^[0-9a-f-]{36}$/u),
      { name: "Profile 1", color: "red", projectIds: [] },
    );
    const dialog = await editor("Profile 1");
    expect(pressed()).toEqual(["Profile 1"]);
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Profile 1");
    expect(name).toHaveFocus();
    expect(chip("Profile 1")).toHaveAttribute("aria-expanded", "true");
  });

  it("opens by double-click, context menu and F2, and not for all projects", async () => {
    mount();
    fireEvent.doubleClick(chip("All projects"));
    fireEvent.contextMenu(chip("All projects"));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.doubleClick(chip("Work"));
    const first = await editor("Work");
    fireEvent.click(within(first).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chip("Work")).toHaveFocus();

    fireEvent.contextMenu(chip("personal"));
    expect(await editor("personal")).toBeInTheDocument();
    expect(pressed()).toEqual(["personal"]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chip("personal")).toHaveFocus();

    fireEvent.keyDown(chip("Work"), { key: "F2" });
    expect(await editor("Work")).toBeInTheDocument();
    expect(pressed()).toEqual(["Work"]);
  });

  it("renames on Enter or blur and restores an emptied name", async () => {
    const user = userEvent.setup();
    const { spies } = mount();
    fireEvent.doubleClick(chip("Work"));
    const name = within(await editor("Work")).getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "  Client work  {Enter}");
    expect(spies.update).toHaveBeenCalledExactlyOnceWith(work.id, { name: "Client work" });
    expect(await editor("Client work")).toBeInTheDocument();
    expect(chip("Client work")).toHaveTextContent("C");

    await user.clear(name);
    await user.tab();
    expect(name).toHaveValue("Client work");
    expect(spies.update).toHaveBeenCalledOnce();
    expect(name).toHaveAttribute("maxlength", "40");
  });

  it("changes the colour from the project colour set", async () => {
    const { spies } = mount();
    fireEvent.doubleClick(chip("Work"));
    const colours = within(await editor("Work")).getByRole("radiogroup", { name: "Colour" });
    expect(within(colours).getAllByRole("radio").map((radio) => radio.getAttribute("aria-label")))
      .toEqual(PROJECT_COLOR_NAMES.map((color) => PROJECT_COLOR_PALETTE[color].label));
    expect(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.teal.label })).toBeChecked();
    fireEvent.click(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label }));
    expect(spies.update).toHaveBeenCalledExactlyOnceWith(work.id, { color: "violet" });
    expect(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label })).toBeChecked();
    expect(chip("Work").style.getPropertyValue("--project-tint-light")).toBe(PROJECT_COLOR_PALETTE.violet.light);
    fireEvent.click(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label }));
    expect(spies.update).toHaveBeenCalledOnce();
  });

  it("ticks projects in and out, pinned first, with chats without a project last", async () => {
    const { spies } = mount();
    fireEvent.doubleClick(chip("Work"));
    const list = within(await editor("Work")).getByRole("group", { name: "Projects in this profile" });
    const boxes = within(list).getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    expect(boxes[0]).toHaveAccessibleName("Site");
    expect(boxes[1]).toHaveAccessibleName("Studio");
    expect(boxes[2]).toHaveAccessibleName("Chats without a project");
    expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    fireEvent.click(boxes[0]!);
    expect(spies.update).toHaveBeenLastCalledWith(work.id, { projectIds: [studio, site] });
    fireEvent.click(within(list).getByRole("checkbox", { name: "Studio" }));
    expect(spies.update).toHaveBeenLastCalledWith(work.id, { projectIds: [site] });
    fireEvent.click(within(list).getByRole("checkbox", { name: "Chats without a project" }));
    expect(spies.update).toHaveBeenLastCalledWith(work.id, { projectIds: [site, scratch] });
    expect(within(list).getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false", "true"]);
  });

  it("moves the profile along the row", async () => {
    const { spies } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    expect(within(dialog).getByRole("button", { name: "Move left" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move right" }));
    expect(spies.reorder).toHaveBeenCalledExactlyOnceWith([personal.id, work.id]);
    expect(within(screen.getByRole("toolbar", { name: "Profiles" })).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
      .toEqual(["All projects", "personal", "Work", "New profile"]);
    expect(within(dialog).getByRole("button", { name: "Move right" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Move left" })).toBeEnabled();
  });

  it("deletes the profile and returns to all projects", async () => {
    const { spies } = mount();
    fireEvent.doubleClick(chip("Work"));
    fireEvent.click(within(await editor("Work")).getByRole("button", { name: "Delete" }));
    expect(spies.remove).toHaveBeenCalledExactlyOnceWith(work.id);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Work" })).toBeNull();
    expect(pressed()).toEqual(["All projects"]);
  });

  it("keeps Tab inside the editor and closes when another profile becomes active", async () => {
    const user = userEvent.setup();
    mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const done = within(dialog).getByRole("button", { name: "Done" });
    done.focus();
    await user.tab();
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(done).toHaveFocus();
    fireEvent.click(chip("personal"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("profile label pill", () => {
  it("names the new profile for a moment after each switch, never on first paint", () => {
    vi.useFakeTimers();
    mount();
    expect(document.querySelector(".profile-label-pill")).toBeNull();
    fireEvent.click(chip("Work"));
    const pill = document.querySelector<HTMLElement>(".profile-label-pill")!;
    expect(pill).toHaveTextContent("WWork");
    expect(pill).toHaveAttribute("aria-hidden", "true");
    expect(pill).not.toHaveClass("is-leaving");
    act(() => { vi.advanceTimersByTime(PROFILE_PILL_HOLD_MS); });
    expect(document.querySelector(".profile-label-pill")).toHaveClass("is-leaving");
    act(() => { vi.advanceTimersByTime(PROFILE_PILL_EXIT_MS); });
    expect(document.querySelector(".profile-label-pill")).toBeNull();
  });

  it("restarts for a quick second switch and names all projects", () => {
    vi.useFakeTimers();
    mount();
    fireEvent.click(chip("Work"));
    act(() => { vi.advanceTimersByTime(PROFILE_PILL_HOLD_MS - 50); });
    fireEvent.click(chip("All projects"));
    const pill = document.querySelector<HTMLElement>(".profile-label-pill")!;
    expect(pill).toHaveTextContent("All projects");
    act(() => { vi.advanceTimersByTime(PROFILE_PILL_HOLD_MS - 1); });
    expect(document.querySelector(".profile-label-pill")).not.toHaveClass("is-leaving");
    act(() => { vi.advanceTimersByTime(1 + PROFILE_PILL_EXIT_MS); });
    expect(document.querySelector(".profile-label-pill")).toBeNull();
  });
});
