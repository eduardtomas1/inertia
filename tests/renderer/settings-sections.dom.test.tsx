import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsView } from "../../src/renderer/src/components/SettingsView";
import { defaultSettings } from "../../src/shared/contracts";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import { conversation } from "./composer-fixtures";
import { settingsProvider, settingsViewProps } from "./settings-view-fixtures";
import { archivedChatsProps } from "./archived-chats-fixtures";

function row(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-setting-id="${id}"]`)!;
}

beforeEach(() => {
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: { getPlatform: () => "darwin", getAppHealth: vi.fn(async () => null) },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

describe("Review settings", () => {
  it("saves diff preferences and confirms each save in its row", async () => {
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "chats" }, onUpdate })} />);
    expect(screen.getByRole("heading", { level: 3, name: "Review and terminal" })).toBeVisible();

    fireEvent.click(screen.getByRole("switch", { name: "Wrap long diff lines" }));
    expect(onUpdate).toHaveBeenCalledWith({ wrapDiffs: !defaultSettings.wrapDiffs });
    fireEvent.click(screen.getByRole("switch", { name: "Ignore whitespace" }));
    expect(onUpdate).toHaveBeenLastCalledWith({ ignoreWhitespace: !defaultSettings.ignoreWhitespace });
    await waitFor(() => expect(within(row("wrap-diffs")).getByRole("status")).toHaveTextContent("Saved"));
    expect(within(row("ignore-whitespace")).getByRole("status")).toHaveTextContent("Saved");
  });
});

describe("Keyboard settings", () => {
  it("resets custom shortcuts to the defaults and is unavailable at the defaults", async () => {
    const onUpdate = vi.fn(async () => undefined);
    const custom = { ...DEFAULT_APP_KEYBINDINGS, search: "u" as const };
    const view = render(<SettingsView {...settingsViewProps({
      target: { section: "keyboard" },
      settings: { ...defaultSettings, keybindings: custom },
      onUpdate,
    })} />);
    const reset = screen.getByRole("button", { name: "Reset shortcuts" });
    expect(screen.getByLabelText("Search everything key")).toHaveValue("u");

    expect(reset).not.toHaveAttribute("aria-disabled");
    reset.focus();
    fireEvent.click(reset);
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ keybindings: DEFAULT_APP_KEYBINDINGS });
    expect(screen.getByLabelText("Search everything key")).toHaveValue("k");
    expect(reset).toHaveAttribute("aria-disabled", "true");
    expect(reset).toBeEnabled();
    expect(reset).toHaveFocus();
    expect(await within(row("reset-shortcuts")).findByText("Saved")).toHaveAttribute("role", "status");

    view.rerender(<SettingsView {...settingsViewProps({ target: { section: "keyboard" }, onUpdate })} />);
    expect(reset).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(reset);
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it("lists the fixed profile shortcuts for the platform", () => {
    const view = render(<SettingsView {...settingsViewProps({ target: { section: "keyboard" } })} />);
    expect(row("switch-profile")).toHaveTextContent("Next or previous profile");
    expect([...row("switch-profile").querySelectorAll("kbd")].map((key) => key.textContent)).toEqual(["⌘⌥←", "⌘⌥→"]);
    expect(row("show-profile")).toHaveTextContent("1 shows all projects; 2 to 9 show your profiles in order. This shortcut is fixed.");
    expect([...row("show-profile").querySelectorAll("kbd")].map((key) => key.textContent)).toEqual(["⌃1", "⌃9"]);
    view.unmount();
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "win32", getAppHealth: vi.fn(async () => null) },
    });
    render(<SettingsView {...settingsViewProps({ target: { section: "keyboard" } })} />);
    expect([...row("switch-profile").querySelectorAll("kbd")].map((key) => key.textContent)).toEqual(["Ctrl+Alt+←", "Ctrl+Alt+→"]);
    expect([...row("show-profile").querySelectorAll("kbd")].map((key) => key.textContent)).toEqual(["Alt+1", "Alt+9"]);
  });

  it("lists the surface chooser shortcut and keeps every key unique", () => {
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "keyboard" }, onUpdate })} />);
    const surface = screen.getByLabelText("Open a surface key");
    expect(row("shortcut-open-surface")).toHaveTextContent("Open a surface");
    expect(surface).toHaveValue("g");
    const disabled = [...surface.querySelectorAll("option")]
      .filter((option) => option.disabled)
      .map((option) => option.value)
      .sort();
    expect(disabled).toEqual(["b", "j", "k", "n", "t"]);
    expect(within(screen.getByLabelText("Search everything key")).getByRole("option", { name: "G" })).toBeDisabled();

    fireEvent.change(surface, { target: { value: "y" } });
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith({
      keybindings: { ...DEFAULT_APP_KEYBINDINGS, "open-surface": "y" },
    });
  });

  it("restores the saved shortcuts and shows an error when the save fails", async () => {
    const onUpdate = vi.fn(async () => { throw new Error("offline"); });
    render(<SettingsView {...settingsViewProps({ target: { section: "keyboard" }, onUpdate })} />);
    fireEvent.change(screen.getByLabelText("New chat key"), { target: { value: "h" } });
    expect(await within(row("shortcut-new-chat")).findByRole("alert")).toHaveTextContent("Couldn't save. Try again.");
    expect(screen.getByLabelText("New chat key")).toHaveValue("n");
  });
});

describe("Archived chats", () => {
  it("restores an archived chat and keeps the navigation free of counts", async () => {
    const archived = { ...conversation("33333333-3333-4333-8333-333333333333"), title: "Old investigation", archivedAt: "2026-09-01T00:00:00.000Z" };
    const onUnarchive = vi.fn();
    render(<SettingsView {...settingsViewProps({
      target: { section: "data" },
      providers: [settingsProvider("codex", "Codex")],
      ...archivedChatsProps([archived]),
      onUnarchive,
    })} />);
    const navigation = within(screen.getByRole("navigation", { name: "Settings sections" }));
    expect(navigation.getByRole("button", { name: "Data" })).toHaveAttribute("aria-current", "page");
    expect(navigation.getByRole("button", { name: "Data" })).toHaveTextContent(/^Data$/u);
    const thread = within(await screen.findByRole("list", { name: "Archived chats" }));
    expect(thread.getByText("Old investigation")).toBeVisible();
    fireEvent.click(thread.getByRole("button", { name: "Restore Old investigation" }));
    expect(onUnarchive).toHaveBeenCalledExactlyOnceWith(archived);
  });
});

describe("Provider settings memory", () => {
  it("keeps the selected provider and tab while moving between sections", async () => {
    render(<SettingsView {...settingsViewProps({
      target: { section: "agents" },
      providers: [settingsProvider("codex", "Codex"), settingsProvider("claude", "Claude")],
    })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Configure Claude" }));
    fireEvent.click(screen.getByRole("tab", { name: /Models/u }));
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(await screen.findByRole("button", { name: "Configure Claude" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("tab", { name: /Models/u })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Codex executable settings", () => {
  it("browses for a Codex executable and returns to automatic discovery", async () => {
    const onUpdate = vi.fn(async () => undefined);
    const onChooseCodexBinary = vi.fn();
    render(<SettingsView {...settingsViewProps({
      target: { section: "agents" },
      providers: [settingsProvider("codex", "Codex")],
      settings: { ...defaultSettings, codexBinaryPath: "/opt/codex/bin/codex" },
      onUpdate,
      onChooseCodexBinary,
    })} />);
    expect(await screen.findByLabelText("Codex executable path")).toHaveValue("/opt/codex/bin/codex");
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    expect(onChooseCodexBinary).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Use automatic" }));
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ codexBinaryPath: "" });
    expect(await within(row("provider-binary-path")).findByText("Saved")).toBeInTheDocument();
  });

  it("shows a failed return to automatic discovery in the binary path field", async () => {
    let reject!: (error: Error) => void;
    const onUpdate = vi.fn(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
    render(<SettingsView {...settingsViewProps({
      target: { section: "agents" },
      providers: [settingsProvider("codex", "Codex")],
      settings: { ...defaultSettings, codexBinaryPath: "/opt/codex/bin/codex" },
      onUpdate,
    })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Use automatic" }));
    await act(async () => reject(new Error("rejected")));
    expect(within(row("provider-binary-path")).getByRole("alert")).toHaveTextContent("Couldn't save. Try again.");
  });
});

describe("Settings shell", () => {
  it("titles each section with one visible heading named after its navigation item", async () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "keyboard" } })} />);
    const title = screen.getByRole("heading", { level: 2 });
    expect(title).toHaveTextContent("Keyboard");
    expect(title).not.toHaveClass("visually-hidden");
    fireEvent.click(screen.getByRole("button", { name: "Chats" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chats"));
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  });

  it("scrolls the active section into the navigation strip when the section changes", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
    try {
      render(<SettingsView {...settingsViewProps({ target: { section: "appearance" } })} />);
      const navigation = screen.getByRole("navigation", { name: "Settings sections" });
      const help = within(navigation).getByRole("button", { name: "Help" });
      scrollIntoView.mockClear();
      fireEvent.click(help);
      await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(help));
      expect(scrollIntoView.mock.calls[scrollIntoView.mock.contexts.indexOf(help)]).toEqual([{ block: "nearest", inline: "nearest" }]);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });
});

describe("Settings section tabs", () => {
  it("turn a vertical wheel into horizontal scrolling only while the tabs overflow", () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "appearance" } })} />);
    const navigation = screen.getByRole("navigation", { name: "Settings sections" });
    Object.defineProperty(navigation, "clientWidth", { configurable: true, value: 400 });
    Object.defineProperty(navigation, "scrollWidth", { configurable: true, value: 400 });
    fireEvent.wheel(navigation, { deltaY: 120 });
    expect(navigation.scrollLeft).toBe(0);
    Object.defineProperty(navigation, "scrollWidth", { configurable: true, value: 900 });
    fireEvent.wheel(navigation, { deltaY: 120 });
    expect(navigation.scrollLeft).toBe(120);
    fireEvent.wheel(navigation, { deltaX: 40, deltaY: 10 });
    expect(navigation.scrollLeft).toBe(120);
  });
});
