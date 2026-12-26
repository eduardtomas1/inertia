import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PROFILE_PILL_EXIT_MS,
  PROFILE_PILL_HOLD_MS,
  ProfileChipRow,
  ProfileLabelPill,
} from "../../src/renderer/src/components/sidebar/ProfileChipRow";
import type { ProfileActions } from "../../src/renderer/src/components/sidebar/profilePresentation";
import { installGlobalShortcuts, type GlobalShortcutActions } from "../../src/renderer/src/utils/globalShortcuts";
import { provideProfileShortcutHandler } from "../../src/renderer/src/utils/profileShortcuts";
import type { ProfileStatusRollup } from "../../src/renderer/src/utils/profileStatus";
import { requestInSidebar, SIDEBAR_REQUEST_LIFETIME_MS } from "../../src/renderer/src/utils/sidebarRequests";
import {
  ALL_PROJECTS,
  resolveWorkScope,
  type WorkScopeSelection,
} from "../../src/renderer/src/utils/workScope";
import type { Project } from "../../src/shared/contracts";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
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
const errands = profile("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "Errands", [], { color: "amber", position: 2 });
const stamp = "2026-10-12T07:00:00.000Z";

function rollup(overrides: Partial<ProfileStatusRollup>): ProfileStatusRollup {
  return { approval: 0, input: 0, failed: 0, working: 0, unread: 0, ...overrides };
}

interface RuntimeView {
  profiles: readonly ProjectProfile[];
  resolved: boolean;
}

function mount(options: {
  profiles?: ProjectProfile[];
  selection?: WorkScopeSelection;
  rollups?: ReadonlyMap<string, ProfileStatusRollup>;
  disabled?: boolean;
  confirmDelete?: boolean;
  resolved?: boolean;
} = {}) {
  const spies = {
    create: vi.fn(), update: vi.fn(), setProject: vi.fn(), move: vi.fn(), remove: vi.fn(), select: vi.fn(),
  };
  const control = { refusing: false, gate: null as Promise<void> | null };
  let saved: ProjectProfile[] = options.profiles ?? [work, personal];
  let view: RuntimeView = options.resolved === false ? { profiles: [], resolved: false } : { profiles: saved, resolved: true };
  let revision = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const apply = async (change: (profiles: ProjectProfile[]) => ProjectProfile[]): Promise<void> => {
    await control.gate;
    if (control.refusing) throw new Error("The runtime refused the change.");
    saved = change(saved).map((entry, position) => ({ ...entry, position }));
  };
  const touched = (entry: ProjectProfile, change: Partial<ProjectProfile>): ProjectProfile => {
    revision += 1;
    return { ...entry, ...change, updatedAt: new Date(Date.parse(stamp) + revision).toISOString() };
  };
  const quietly = (change: (profiles: ProjectProfile[]) => ProjectProfile[]): void => {
    apply(change).catch(() => undefined);
  };
  const withProject = (entry: ProjectProfile, projectId: string, included: boolean): ProjectProfile => {
    if (entry.projectIds.includes(projectId) === included) return entry;
    return touched(entry, {
      projectIds: included ? [...entry.projectIds, projectId] : entry.projectIds.filter((candidate) => candidate !== projectId),
    });
  };
  const actions: ProfileActions = {
    create: (id, draft) => {
      spies.create(id, draft);
      return apply((current) => [...current, { ...draft, id, position: current.length, createdAt: stamp, updatedAt: stamp }]);
    },
    update: (id, update) => {
      spies.update(id, update);
      return apply((current) => current.map((entry) => (entry.id === id ? touched(entry, update) : entry)));
    },
    setProject: (id, projectId, included) => {
      spies.setProject(id, projectId, included);
      return apply((current) => current.map((entry) => (entry.id === id ? withProject(entry, projectId, included) : entry)));
    },
    move: (id, offset) => {
      spies.move(id, offset);
      quietly((current) => {
        const order = [...current];
        const index = order.findIndex((entry) => entry.id === id);
        const target = index + offset;
        if (index < 0 || target < 0 || target >= order.length) return order;
        [order[index], order[target]] = [order[target]!, order[index]!];
        return order;
      });
    },
    remove: (id) => {
      spies.remove(id);
      quietly((current) => current.filter((entry) => entry.id !== id));
    },
  };
  function Harness() {
    const { profiles, resolved } = useSyncExternalStore(subscribe, () => view);
    const [selection, setSelection] = useState(options.selection ?? ALL_PROJECTS);
    const [editingId, setEditingId] = useState<string | null>(null);
    const scope = resolveWorkScope(selection, projects, profiles);
    return (
      <div className="sidebar">
        <ProfileLabelPill scope={scope} resolved={resolved} />
        <ProfileChipRow
          scope={scope}
          profiles={profiles}
          projects={projects}
          rollups={options.rollups ?? new Map()}
          disabled={options.disabled ?? false}
          confirmDelete={options.confirmDelete ?? false}
          shortcutLabel={(index) => `⌃${index + 1}`}
          actions={actions}
          editingId={editingId}
          onEditingChange={setEditingId}
          onSelect={(next) => {
            spies.select(next);
            setSelection(next);
          }}
        />
      </div>
    );
  }
  const rendered = render(<Harness />);
  const deliver = (): void => {
    act(() => {
      view = { profiles: saved, resolved: true };
      listeners.forEach((listener) => listener());
    });
  };
  const settle = (): Promise<void> => act(async () => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  });
  const snapshot = async (): Promise<void> => {
    await settle();
    deliver();
  };
  const hold = (): (() => void) => {
    let open = (): void => undefined;
    control.gate = new Promise<void>((resolve) => { open = resolve; });
    return () => {
      control.gate = null;
      open();
    };
  };
  const elsewhere = (change: (profiles: ProjectProfile[]) => ProjectProfile[]): void => {
    saved = change(saved).map((entry, position) => ({ ...entry, position }));
  };
  return { ...rendered, spies, control, deliver, settle, snapshot, hold, elsewhere, saved: () => saved };
}

const row = (): HTMLElement => screen.getByRole("toolbar", { name: "Profiles" });
const chip = (name: string): HTMLElement => within(row()).getByRole("button", { name });
const chipNames = (): (string | null)[] => within(row()).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
const pressed = (): string[] => within(row())
  .getAllByRole("button", { pressed: true }).map((button) => button.getAttribute("aria-label") ?? "");
const editor = (name: string): Promise<HTMLElement> => screen.findByRole("dialog", { name: `Edit profile ${name}` });
const nameField = (dialog: HTMLElement): HTMLElement => within(dialog).getByRole("textbox", { name: "Profile name" });
const projectList = (dialog: HTMLElement): HTMLElement => within(dialog).getByRole("group", { name: "Projects in this profile" });
const ticks = (dialog: HTMLElement): (string | null)[] => within(projectList(dialog))
  .getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"));

function dismissFromOutside(dialog: HTMLElement): void {
  const closed = new Event("toggle");
  Object.defineProperty(closed, "newState", { value: "closed" });
  fireEvent(dialog.parentElement!, closed);
}

function press(target: HTMLElement, chord: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...chord });
  Object.defineProperty(event, "getModifierState", { value: () => false });
  fireEvent(target, event);
  return event;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("profile chips", () => {
  it("lists all projects, each profile by its initial in its colour, and the add button", () => {
    mount();
    expect(chipNames()).toEqual(["All projects", "Work", "personal", "New profile"]);
    expect(chip("Work")).toHaveTextContent("W");
    expect(chip("personal")).toHaveTextContent("P");
    expect(chip("Work")).toHaveClass("has-project-tint");
    expect(chip("Work").style.getPropertyValue("--project-tint-light")).toBe(PROJECT_COLOR_PALETTE.teal.light);
    expect(chip("Work").style.getPropertyValue("--project-tint-dark")).toBe(PROJECT_COLOR_PALETTE.teal.dark);
    expect(pressed()).toEqual(["All projects"]);
    expect(chip("All projects")).toHaveClass("is-active");
  });

  it("scrolls the chips on their own and keeps the add button beside them", () => {
    mount();
    const scroller = row().querySelector(".sidebar-profile-chips")!;
    expect([...scroller.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")))
      .toEqual(["All projects", "Work", "personal"]);
    expect(scroller).toHaveAttribute("data-profile-swipe-exempt");
    expect(chip("New profile").parentElement).toBe(row());
  });

  it("scrolls the chips sideways with an ordinary mouse wheel", () => {
    mount();
    const scroller = row().querySelector<HTMLElement>(".sidebar-profile-chips")!;
    fireEvent.wheel(chip("Work"), { deltaY: 60 });
    expect(scroller.scrollLeft).toBe(60);
    fireEvent.wheel(chip("Work"), { deltaY: -20 });
    expect(scroller.scrollLeft).toBe(40);
    fireEvent.wheel(chip("Work"), { deltaX: 30, deltaY: 10 });
    expect(scroller.scrollLeft).toBe(40);
  });

  it("switches on click, keeps exactly one chip active and announces the change", () => {
    const { spies } = mount();
    const status = within(row()).getByRole("status");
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
    expect(within(row()).getAllByRole("button").filter((button) => button.tabIndex === 0)).toEqual([chip("Work")]);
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
    const { spies, snapshot } = mount({ selection: { kind: "project", projectId: studio } });
    expect(pressed()).toEqual(["Studio"]);
    expect(chip("Studio")).toHaveAccessibleDescription("Studio · Only this project ⌃4");
    fireEvent.click(chip("New profile"));
    expect(spies.create).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^[0-9a-f-]{36}$/u),
      { name: "Profile 1", color: "red", projectIds: [studio] },
    );
    await snapshot();
    expect(await editor("Profile 1")).toBeInTheDocument();
    expect(pressed()).toEqual(["Profile 1"]);
    expect(screen.queryByRole("button", { name: "Studio" })).toBeNull();
  });

  it("sends one create at a time and lets the add button work again after the app refuses one", async () => {
    const { spies, control, settle, snapshot } = mount();
    control.refusing = true;
    fireEvent.click(chip("New profile"));
    fireEvent.click(chip("New profile"));
    expect(spies.create).toHaveBeenCalledOnce();
    await snapshot();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chipNames()).toEqual(["All projects", "Work", "personal", "New profile"]);

    control.refusing = false;
    fireEvent.click(chip("New profile"));
    expect(spies.create).toHaveBeenCalledTimes(2);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    await snapshot();
    expect(await editor("Profile 1")).toBeInTheDocument();
    expect(pressed()).toEqual(["Profile 1"]);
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
    const { spies, snapshot } = mount();
    act(() => requestInSidebar({ kind: "new-profile" }));
    expect(spies.create).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^[0-9a-f-]{36}$/u),
      { name: "Profile 1", color: "red", projectIds: [] },
    );
    await snapshot();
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
    fireEvent.keyDown(chip("Work"), { key: "F10", shiftKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chip("Work")).toHaveAccessibleDescription("⌃2");
    fireEvent.click(chip("personal"));
    expect(pressed()).toEqual(["personal"]);
  });
});

describe("profile editor", () => {
  it("stays where the person went when they switch before a new profile arrives", async () => {
    const { snapshot } = mount();
    fireEvent.click(chip("New profile"));
    fireEvent.click(chip("personal"));
    await snapshot();
    expect(chipNames()).toEqual(["All projects", "Work", "personal", "Profile 1", "New profile"]);
    expect(pressed()).toEqual(["personal"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates a profile, makes it active and opens its editor on the name", async () => {
    const { spies, snapshot } = mount();
    fireEvent.click(chip("New profile"));
    expect(spies.create).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^[0-9a-f-]{36}$/u),
      { name: "Profile 1", color: "red", projectIds: [] },
    );
    await snapshot();
    const dialog = await editor("Profile 1");
    expect(pressed()).toEqual(["Profile 1"]);
    expect(nameField(dialog)).toHaveValue("Profile 1");
    expect(nameField(dialog)).toHaveFocus();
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

  it("opens from the keyboard's menu key and Shift+F10 without moving along the row", async () => {
    mount();
    chip("All projects").focus();
    fireEvent.keyDown(chip("All projects"), { key: "ContextMenu" });
    fireEvent.keyDown(chip("All projects"), { key: "F10", shiftKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();

    const menuKey = fireEvent.keyDown(chip("personal"), { key: "ContextMenu" });
    expect(menuKey).toBe(false);
    fireEvent.keyDown(await editor("personal"), { key: "Escape" });

    fireEvent.keyDown(chip("Work"), { key: "F10" });
    expect(screen.queryByRole("dialog")).toBeNull();
    const shiftF10 = fireEvent.keyDown(chip("Work"), { key: "F10", shiftKey: true });
    expect(shiftF10).toBe(false);
    expect(await editor("Work")).toBeInTheDocument();
    expect(pressed()).toEqual(["Work"]);
  });

  it("is a modal dialog, so the app's shortcuts wait until it closes", async () => {
    const selectProfile = vi.fn(() => true);
    const withdraw = provideProfileShortcutHandler(selectProfile);
    const current: { current: GlobalShortcutActions } = {
      current: {
        keybindings: DEFAULT_APP_KEYBINDINGS,
        createConversation: vi.fn(),
        mobileNavigation: false,
        suspended: false,
        toggleTerminal: vi.fn(),
        openSurfaceChooser: vi.fn(),
        setPaletteOpen: vi.fn(),
        setSidebarCollapsed: vi.fn(),
        setSidebarOpen: vi.fn(),
        toggleSettings: vi.fn(),
        openTasks: vi.fn(),
      },
    };
    const uninstall = installGlobalShortcuts(window, current, "darwin");
    mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    fireEvent.change(nameField(dialog), { target: { value: "Client work" } });
    press(nameField(dialog), { key: "ArrowRight", metaKey: true, altKey: true });
    press(nameField(dialog), { key: "2", code: "Digit2", ctrlKey: true });
    const search = press(nameField(dialog), { key: "k", code: "KeyK", metaKey: true });
    expect(selectProfile).not.toHaveBeenCalled();
    expect(current.current.setPaletteOpen).not.toHaveBeenCalled();
    expect(search.defaultPrevented).toBe(true);
    expect(nameField(dialog)).toHaveValue("Client work");
    expect(pressed()).toEqual(["Work"]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    press(chip("Work"), { key: "ArrowRight", metaKey: true, altKey: true });
    expect(selectProfile).toHaveBeenCalledExactlyOnceWith({ kind: "step", step: 1 });
    press(chip("Work"), { key: "k", code: "KeyK", metaKey: true });
    expect(current.current.setPaletteOpen).toHaveBeenCalledExactlyOnceWith(true);
    uninstall();
    withdraw();
  });

  it("shows no caption headings, only named controls", async () => {
    mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    expect(dialog.querySelectorAll("label, h1, h2, h3, h4, h5, h6, legend")).toHaveLength(0);
    for (const caption of ["Name", "Colour", "Projects"]) {
      expect(within(dialog).queryByText(caption)).toBeNull();
    }
    expect(nameField(dialog)).toBeInTheDocument();
    expect(within(dialog).getByRole("radiogroup", { name: "Profile colour" })).toBeInTheDocument();
    expect(projectList(dialog)).toBeInTheDocument();
  });

  it("sends a refused name again on Enter, and a refused colour again on the next click", async () => {
    const { spies, control, settle, snapshot, saved } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const name = nameField(dialog);
    control.refusing = true;
    fireEvent.change(name, { target: { value: "Client work" } });
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(spies.update).toHaveBeenCalledExactlyOnceWith(work.id, { name: "Client work" });
    await snapshot();
    expect(name).toHaveValue("Client work");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Pink" }));
    await settle();

    control.refusing = false;
    fireEvent.keyDown(name, { key: "Enter" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Pink" }));
    expect(spies.update.mock.calls.slice(1)).toEqual([
      [work.id, { color: "pink" }],
      [work.id, { name: "Client work" }],
      [work.id, { color: "pink" }],
    ]);
    await snapshot();
    expect(saved()[0]).toMatchObject({ name: "Client work", color: "pink" });
    fireEvent.click(within(await editor("Client work")).getByRole("button", { name: "Done" }));
    expect(spies.update).toHaveBeenCalledTimes(4);
  });

  it("keeps waiting for a newer name when an earlier one is refused", async () => {
    const { spies, control, hold, settle, snapshot, saved } = mount();
    fireEvent.doubleClick(chip("Work"));
    const name = nameField(await editor("Work"));
    const save = (value: string): void => {
      fireEvent.change(name, { target: { value } });
      fireEvent.keyDown(name, { key: "Enter" });
    };
    control.refusing = true;
    save("Clients");
    const release = hold();
    save("Client work");
    await settle();
    control.refusing = false;
    save("Client work");
    expect(spies.update.mock.calls.map(([, update]) => update.name)).toEqual(["Clients", "Client work"]);
    release();
    await snapshot();
    expect(saved()[0]?.name).toBe("Client work");
  });

  it("can move and delete again after the app refuses", async () => {
    const { spies, control, snapshot } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    control.refusing = true;
    fireEvent.click(within(dialog).getByRole("button", { name: "Move right" }));
    await snapshot();
    fireEvent.click(within(dialog).getByRole("button", { name: "Move right" }));
    expect(spies.move).toHaveBeenCalledTimes(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await snapshot();
    expect(chipNames()).toContain("Work");
    fireEvent.doubleClick(chip("Work"));
    control.refusing = false;
    fireEvent.click(within(await editor("Work")).getByRole("button", { name: "Delete" }));
    await snapshot();
    expect(spies.remove).toHaveBeenCalledTimes(2);
    expect(chipNames()).not.toContain("Work");
  });

  it("renames on Enter or blur and restores an emptied name", async () => {
    const user = userEvent.setup();
    const { spies, snapshot } = mount();
    fireEvent.doubleClick(chip("Work"));
    const name = nameField(await editor("Work"));
    await user.clear(name);
    await user.type(name, "  Client work  {Enter}");
    expect(spies.update).toHaveBeenCalledExactlyOnceWith(work.id, { name: "Client work" });
    expect(name).toHaveValue("Client work");
    await snapshot();
    expect(await editor("Client work")).toBeInTheDocument();
    expect(chip("Client work")).toHaveTextContent("C");

    await user.clear(name);
    await user.tab();
    expect(name).toHaveValue("Client work");
    expect(spies.update).toHaveBeenCalledOnce();
    expect(name).toHaveAttribute("maxlength", "40");
  });

  it("keeps a name still being typed when the editor closes, however it closes", async () => {
    const { spies, snapshot } = mount();
    fireEvent.doubleClick(chip("Work"));
    let dialog = await editor("Work");
    fireEvent.change(nameField(dialog), { target: { value: "Client" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(spies.update).toHaveBeenLastCalledWith(work.id, { name: "Client" });
    await snapshot();

    fireEvent.doubleClick(chip("Client"));
    dialog = await editor("Client");
    fireEvent.change(nameField(dialog), { target: { value: "Client work" } });
    fireEvent.click(chip("personal"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spies.update).toHaveBeenLastCalledWith(work.id, { name: "Client work" });
    await snapshot();

    fireEvent.doubleClick(chip("Client work"));
    dialog = await editor("Client work");
    fireEvent.change(nameField(dialog), { target: { value: "Clients" } });
    dismissFromOutside(dialog);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spies.update).toHaveBeenLastCalledWith(work.id, { name: "Clients" });
    expect(spies.update).toHaveBeenCalledTimes(3);
    await snapshot();
    expect(chipNames()).toEqual(["All projects", "Clients", "personal", "New profile"]);
  });

  it("drops a name still being typed on Escape", async () => {
    const { spies } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    fireEvent.change(nameField(dialog), { target: { value: "Client work" } });
    fireEvent.keyDown(nameField(dialog), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spies.update).not.toHaveBeenCalled();
    expect(chip("Work")).toHaveFocus();
  });

  it("offers the project colours as filled swatches and marks only the chosen one", async () => {
    const { spies, snapshot } = mount();
    fireEvent.doubleClick(chip("Work"));
    const colours = within(await editor("Work")).getByRole("radiogroup", { name: "Profile colour" });
    const swatches = within(colours).getAllByRole("radio");
    const marked = (): (string | null)[] => swatches
      .filter((swatch) => swatch.querySelector("svg")).map((swatch) => swatch.getAttribute("aria-label"));
    expect(swatches.map((swatch) => swatch.getAttribute("aria-label")))
      .toEqual(PROJECT_COLOR_NAMES.map((color) => PROJECT_COLOR_PALETTE[color].label));
    PROJECT_COLOR_NAMES.forEach((color, index) => {
      const swatch = swatches[index]!;
      expect(swatch).toHaveClass("project-swatch");
      expect(swatch.style.getPropertyValue("--project-tint-light")).toBe(PROJECT_COLOR_PALETTE[color].light);
      expect(swatch.style.getPropertyValue("--project-tint-dark")).toBe(PROJECT_COLOR_PALETTE[color].dark);
      expect(swatch.querySelectorAll(".project-swatch-fill")).toHaveLength(1);
    });
    expect(colours).toHaveClass("project-swatches");
    expect(marked()).toEqual([PROJECT_COLOR_PALETTE.teal.label]);
    expect(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.teal.label })).toBeChecked();
    expect(swatches.filter((swatch) => swatch.tabIndex === 0)).toHaveLength(1);

    fireEvent.click(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label }));
    expect(spies.update).toHaveBeenCalledExactlyOnceWith(work.id, { color: "violet" });
    await snapshot();
    expect(marked()).toEqual([PROJECT_COLOR_PALETTE.violet.label]);
    expect(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label })).toBeChecked();
    expect(chip("Work").style.getPropertyValue("--project-tint-light")).toBe(PROJECT_COLOR_PALETTE.violet.light);
    fireEvent.click(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label }));
    expect(spies.update).toHaveBeenCalledOnce();

    fireEvent.keyDown(within(colours).getByRole("radio", { name: PROJECT_COLOR_PALETTE.violet.label }), { key: "ArrowRight" });
    expect(spies.update).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toHaveAttribute("role", "radio");
  });

  it("ticks projects in and out one at a time, pinned first, with chats without a project last", async () => {
    const { spies, snapshot, saved } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const boxes = within(projectList(dialog)).getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    expect(boxes[0]).toHaveAccessibleName("Site");
    expect(boxes[1]).toHaveAccessibleName("Studio");
    expect(boxes[2]).toHaveAccessibleName("Chats without a project");
    expect(ticks(dialog)).toEqual(["false", "true", "false"]);
    fireEvent.click(boxes[0]!);
    expect(spies.setProject).toHaveBeenLastCalledWith(work.id, site, true);
    await snapshot();
    fireEvent.click(within(projectList(dialog)).getByRole("checkbox", { name: "Studio" }));
    expect(spies.setProject).toHaveBeenLastCalledWith(work.id, studio, false);
    await snapshot();
    fireEvent.click(within(projectList(dialog)).getByRole("checkbox", { name: "Chats without a project" }));
    expect(spies.setProject).toHaveBeenLastCalledWith(work.id, scratch, true);
    expect(ticks(dialog)).toEqual(["true", "false", "true"]);
    await snapshot();
    expect(ticks(dialog)).toEqual(["true", "false", "true"]);
    expect(saved()[0]!.projectIds).toEqual([site, scratch]);
    expect(spies.setProject).toHaveBeenCalledTimes(3);
    expect(spies.update).not.toHaveBeenCalled();
  });

  it("keeps every tick made before the app answers, through an older snapshot", async () => {
    const { deliver, hold, settle, snapshot, saved } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const release = hold();
    fireEvent.click(within(projectList(dialog)).getByRole("checkbox", { name: "Site" }));
    fireEvent.click(within(projectList(dialog)).getByRole("checkbox", { name: "Chats without a project" }));
    expect(ticks(dialog)).toEqual(["true", "true", "true"]);
    deliver();
    expect(ticks(dialog)).toEqual(["true", "true", "true"]);
    release();
    await settle();
    expect(ticks(dialog)).toEqual(["true", "true", "true"]);
    await snapshot();
    expect(ticks(dialog)).toEqual(["true", "true", "true"]);
    expect(saved()[0]!.projectIds).toEqual([studio, site, scratch]);
  });

  it("follows a quick tick and untick of one project", async () => {
    const { spies, snapshot, saved } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const box = within(projectList(dialog)).getByRole("checkbox", { name: "Site" });
    fireEvent.click(box);
    fireEvent.click(box);
    expect(spies.setProject.mock.calls).toEqual([[work.id, site, true], [work.id, site, false]]);
    expect(ticks(dialog)).toEqual(["false", "true", "false"]);
    await snapshot();
    expect(ticks(dialog)).toEqual(["false", "true", "false"]);
    expect(saved()[0]!.projectIds).toEqual([studio]);
  });

  it("unticks a project the app refused to add", async () => {
    const { control, settle } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    control.refusing = true;
    fireEvent.click(within(projectList(dialog)).getByRole("checkbox", { name: "Site" }));
    expect(ticks(dialog)).toEqual(["true", "true", "false"]);
    await settle();
    expect(ticks(dialog)).toEqual(["false", "true", "false"]);
  });

  it("shows a change to the profile made somewhere else", async () => {
    const { deliver, elsewhere, snapshot } = mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    fireEvent.click(within(projectList(dialog)).getByRole("checkbox", { name: "Site" }));
    await snapshot();
    elsewhere((current) => current.map((entry) => (entry.id === work.id ? { ...entry, projectIds: [scratch] } : entry)));
    deliver();
    expect(ticks(dialog)).toEqual(["false", "false", "true"]);
  });

  it("moves the profile along the row, one step for each press", async () => {
    const { spies, snapshot } = mount({ profiles: [work, personal, errands] });
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const left = within(dialog).getByRole("button", { name: "Move left" });
    const right = within(dialog).getByRole("button", { name: "Move right" });
    expect(left).toHaveAttribute("aria-disabled", "true");
    expect(left).toBeEnabled();
    fireEvent.click(left);
    expect(spies.move).not.toHaveBeenCalled();
    expect(right).not.toHaveAttribute("aria-disabled");

    right.focus();
    fireEvent.click(right);
    fireEvent.click(right);
    expect(spies.move.mock.calls).toEqual([[work.id, 1], [work.id, 1]]);
    await snapshot();
    expect(chipNames()).toEqual(["All projects", "personal", "Errands", "Work", "New profile"]);
    expect(right).toHaveAttribute("aria-disabled", "true");
    expect(right).toHaveFocus();
    expect(left).not.toHaveAttribute("aria-disabled");
    fireEvent.click(left);
    expect(spies.move).toHaveBeenLastCalledWith(work.id, -1);
  });

  it("deletes at once when destructive actions need no confirmation, and moves focus to all projects", async () => {
    const { spies, snapshot } = mount({ confirmDelete: false });
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    fireEvent.change(nameField(dialog), { target: { value: "Client work" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(spies.remove).toHaveBeenCalledExactlyOnceWith(work.id);
    expect(spies.update).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pressed()).toEqual(["All projects"]);
    expect(chip("All projects")).toHaveFocus();
    await snapshot();
    expect(chipNames()).toEqual(["All projects", "personal", "New profile"]);
    expect(chip("All projects")).toHaveFocus();
  });

  it("asks before deleting when destructive actions are confirmed", async () => {
    const { spies } = mount({ confirmDelete: true });
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    expect(within(dialog).queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete…" }));
    const confirm = within(dialog).getByRole("group", { name: "Confirm deleting Work" });
    expect(confirm).toHaveTextContent("Delete this profile?");
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(within(dialog).queryByRole("button", { name: "Done" })).toBeNull();
    expect(spies.remove).not.toHaveBeenCalled();

    fireEvent.keyDown(within(confirm).getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(within(dialog).queryByRole("group", { name: "Confirm deleting Work" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Delete…" })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete…" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).getByRole("button", { name: "Delete…" })).toHaveFocus();
    expect(spies.remove).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete…" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(spies.remove).toHaveBeenCalledExactlyOnceWith(work.id);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pressed()).toEqual(["All projects"]);
    expect(chip("All projects")).toHaveFocus();
  });

  it("keeps Tab inside the editor and closes when another profile becomes active", async () => {
    const user = userEvent.setup();
    mount();
    fireEvent.doubleClick(chip("Work"));
    const dialog = await editor("Work");
    const done = within(dialog).getByRole("button", { name: "Done" });
    done.focus();
    await user.tab();
    expect(nameField(dialog)).toHaveFocus();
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

  it("stays out of sight when the app opens on the profile it was last showing", () => {
    vi.useFakeTimers();
    const { deliver } = mount({ resolved: false, selection: { kind: "profile", profileId: work.id } });
    expect(pressed()).toEqual(["All projects"]);
    deliver();
    expect(pressed()).toEqual(["Work"]);
    expect(document.querySelector(".profile-label-pill")).toBeNull();
    fireEvent.click(chip("personal"));
    expect(document.querySelector(".profile-label-pill")).toHaveTextContent("Ppersonal");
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
