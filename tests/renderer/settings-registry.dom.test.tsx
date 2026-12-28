import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SETTINGS_SECTIONS } from "../../src/renderer/src/components/settingsSections";
import { SETTINGS_SECTION_ROWS } from "../../src/renderer/src/components/settingsRows";
import type { SettingsSummaryContext } from "../../src/renderer/src/components/settings/settingsSummaries";
import { legacySettingsTarget, parseSettingsTarget } from "../../src/renderer/src/lib/settingsTarget";
import { SETTINGS_SECTION_IDS } from "../../src/shared/settings-sections";
import { defaultSettings, type Conversation, type Project } from "../../src/shared/contracts";
import { emptyMascotStatus, MASCOT_CHARACTERS, type MascotSnapshot } from "../../src/shared/mascot";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { conversation, deferred } from "./composer-fixtures";
import { RoutedSettingsView, settingsCategoryRow, settingsProvider, settingsViewProps } from "./settings-view-fixtures";
import { archivedChatsProps } from "./archived-chats-fixtures";

const themeLibraryRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock("../../src/renderer/src/components/ThemeLibrary", () => ({
  ThemeLibrary: () => {
    themeLibraryRenders.count += 1;
    return <div data-setting-id="appearance-mode"><strong>Mode</strong></div>;
  },
}));

const project: Project = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "Studio",
  path: "/workspace/studio",
  normalizedPath: "/workspace/studio",
  repositoryIdentity: "git:/workspace/studio/.git",
  repositoryRoot: "/workspace/studio",
  repositoryRelativePath: "",
  groupingMode: null,
  gitRepositoryLimit: 16,
  color: "#5661d8",
  status: "ready",
  createdAt: "2026-09-09T08:00:00.000Z",
  updatedAt: "2026-09-09T08:00:00.000Z",
  preferences: defaultProjectPreferences(),
};

const privateConnectState = {
  available: true,
  enabled: true,
  status: "ready",
  statusMessage: null,
  externalUrl: "https://inertia.example.ts.net",
  diagnostics: { tailscale: "connected", magicDns: "available", gatewayPort: null, servePort: null, externalUrl: null, mappingOwnership: "owned", errorClass: null },
  activeSessions: 0,
  devices: [],
  pendingPairings: [],
  invitation: null,
  notice: null,
};

function installFullBridge(): void {
  const known: Record<string, unknown> = {
    getPlatform: () => "darwin",
    getPrivateConnectState: vi.fn(async () => privateConnectState),
  };
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: new Proxy(known, {
      get: (target, key: string) => {
        if (key in target) return target[key];
        if (key === "then") return undefined;
        return key.startsWith("on") ? vi.fn(() => () => undefined) : vi.fn(async () => null);
      },
    }),
  });
  Object.defineProperty(window, "inertiaMascot", {
    configurable: true,
    value: {
      snapshot: vi.fn(async () => ({ preferences: { enabled: true, motion: true }, status: emptyMascotStatus() })),
      onChanged: vi.fn(() => () => undefined),
    },
  });
}

function settingRowIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-setting-id]")].map((row) => row.dataset.settingId!);
}

beforeEach(() => {
  themeLibraryRenders.count = 0;
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: {
      getPlatform: () => "darwin",
      getAppHealth: vi.fn(async () => null),
      getBackendCredentialState: vi.fn(async () => ({
        profileId: "discord-release-webhook",
        hasSecret: false,
        maskedValue: null,
        credentialGeneration: null,
        storage: { available: true, provider: "keychain" as const, message: null },
      })),
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
  Reflect.deleteProperty(window, "inertiaMascot");
});

describe("Settings section registry", () => {
  it("lists the ten sections once, in order, with distinct icons and unique row ids", () => {
    expect(SETTINGS_SECTIONS.map(({ id, label }) => [id, label])).toEqual([
      ["appearance", "Appearance"], ["chats", "Chats"], ["notifications", "Notifications"], ["keyboard", "Keyboard"],
      ["agents", "Agents"], ["custom-agents", "Custom agents"], ["projects", "Projects"], ["devices", "Devices & integrations"], ["data", "Data"], ["help", "Help"],
    ]);
    expect([...SETTINGS_SECTION_IDS]).toEqual(SETTINGS_SECTIONS.map(({ id }) => id));
    expect(new Set(SETTINGS_SECTIONS.map(({ icon }) => icon)).size).toBe(SETTINGS_SECTIONS.length);
    const rowIds = SETTINGS_SECTIONS.flatMap(({ rows }) => rows.map(({ id }) => id));
    expect(new Set(rowIds).size).toBe(rowIds.length);
    expect(SETTINGS_SECTIONS.find(({ id }) => id === "keyboard")!.rows)
      .toContainEqual(expect.objectContaining({ id: "open-settings", sectionId: "keyboard", title: "Open settings", group: "App shortcuts" }));
    expect(SETTINGS_SECTIONS.map(({ id, label, rows }) => ({ id, label, rows }))).toEqual(SETTINGS_SECTION_ROWS);
    for (const section of SETTINGS_SECTIONS) {
      expect(section.rows.length).toBeGreaterThan(0);
      expect(section.rows.every(({ sectionId }) => sectionId === section.id)).toBe(true);
    }
  });

  it("gives every section a summary that states a value even before anything is set up or loaded", () => {
    const nothingYet = {
      settings: defaultSettings,
      providers: [],
      backendProfiles: [],
      backendDefaults: [],
      projects: [],
      regularProjects: [],
      conversations: [],
      appUpdateStatus: null,
      privateConnect: { state: null, error: null },
    } as unknown as SettingsSummaryContext;
    for (const section of SETTINGS_SECTIONS) {
      expect(section.summary, section.id).toBeTypeOf("function");
      expect(section.summary(nothingYet).trim(), section.id).not.toBe("");
    }
  });

  it.each([
    "general", "snapshots", "providers", "backends", "connections", "discord", "diagnostics", "source", "keybindings", "support", "archive",
  ] as const)("maps the old %s section to an existing section and row", (legacy) => {
    const target = legacySettingsTarget(legacy);
    const section = SETTINGS_SECTIONS.find(({ id }) => id === target.section);
    expect(section).toBeDefined();
    if (target.anchor) expect(section!.rows.map(({ id }) => id)).toContain(target.anchor);
  });

  it("validates settings targets at the navigation boundary and maps old section ids", () => {
    expect(parseSettingsTarget({ section: "chats", anchor: "terminal-font-size" }))
      .toEqual({ section: "chats", anchor: "terminal-font-size" });
    expect(parseSettingsTarget({ section: "diagnostics", selection: { incidentId: "11111111-1111-4111-8111-111111111111" } }))
      .toEqual({ section: "help", anchor: "diagnostics-incidents", selection: { incidentId: "11111111-1111-4111-8111-111111111111" } });
    expect(parseSettingsTarget({ section: "backends", profileId: "custom:team" }))
      .toEqual({ section: "agents", anchor: "model-backends", profileId: "custom:team" });
    expect(parseSettingsTarget({ section: "source", anchor: "ignore-whitespace" }))
      .toEqual({ section: "chats", anchor: "ignore-whitespace" });
    for (const value of [
      null,
      { section: "unknown" },
      { section: "toString" },
      { section: "appearance", anchor: "Bad anchor" },
      { section: "appearance", extra: true },
      { section: "appearance", selection: { incidentId: "11111111-1111-4111-8111-111111111111" } },
      { section: "projects", projectId: "not-a-uuid" },
    ]) expect(parseSettingsTarget(value)).toBeNull();
  });
});

describe("Settings row metadata coverage", () => {
  it("has one metadata row for every rendered setting row in every section, and renders every metadata row", async () => {
    installFullBridge();
    const views = [
      ...SETTINGS_SECTIONS.map(({ id }) => ({ section: id, projectId: id === "projects" ? project.id : undefined })),
      { section: "projects" as const, projectId: undefined },
    ];
    const rendered = new Map<string, Set<string>>();
    const mislabelled: string[] = [];
    for (const target of views) {
      render(<RoutedSettingsView {...settingsViewProps({
        target,
        onReportCommand: vi.fn(async () => ({ type: "request.ok" as const, requestId: "coverage" })),
        settings: { ...defaultSettings, completionSound: { ...defaultSettings.completionSound, enabled: true } },
        providers: [settingsProvider("codex", "Codex"), settingsProvider("claude", "Claude")],
        projects: [project],
        ...archivedChatsProps([{ ...conversation("33333333-3333-4333-8333-333333333333"), archivedAt: "2026-09-01T00:00:00.000Z" }]),
      })} />);
      const expected = SETTINGS_SECTIONS.find(({ id }) => id === target.section)!.rows
        .filter(({ group }) => target.section !== "projects" || (target.projectId ? group !== "All projects" : group === "All projects"))
        .map(({ id }) => id);
      await waitFor(() => expect(settingRowIds()).toEqual(expect.arrayContaining(expected)));
      await waitFor(() => expect(screen.queryByText("Loading archived chats…")).toBeNull());
      for (const row of SETTINGS_SECTIONS.find(({ id }) => id === target.section)!.rows.filter(({ id }) => expected.includes(id))) {
        const element = document.querySelector(`[data-setting-id="${row.id}"]`)!;
        const labels = [element.textContent ?? "", ...[element, ...element.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label") ?? "")];
        if (!labels.some((label) => label.includes(row.title))) mislabelled.push(`${row.id}: ${row.title}`);
      }
      const ids = rendered.get(target.section) ?? new Set<string>();
      for (const id of settingRowIds()) ids.add(id);
      rendered.set(target.section, ids);
      cleanup();
    }
    for (const section of SETTINGS_SECTIONS) {
      expect([...rendered.get(section.id)!].sort()).toEqual(section.rows.map(({ id }) => id).sort());
    }
    expect(mislabelled).toEqual([]);
  });
});

describe("Settings anchors", () => {
  it("indexes each mascot name in the character row", () => {
    const character = SETTINGS_SECTION_ROWS.flatMap((section) => section.rows).find((row) => row.id === "mascot-character");
    expect(character?.keywords).toEqual(expect.arrayContaining([...MASCOT_CHARACTERS]));
  });

  it("focuses the selected mascot when a character search opens before the snapshot arrives", async () => {
    installFullBridge();
    const pending = deferred<MascotSnapshot>();
    vi.mocked(window.inertiaMascot!.snapshot).mockReturnValueOnce(pending.promise);
    render(<RoutedSettingsView {...settingsViewProps({ target: { section: "notifications", anchor: "mascot-character" } })} />);
    const group = await screen.findByRole("radiogroup", { name: "Character" });
    await waitFor(() => expect(group).toHaveFocus());
    pending.resolve({ preferences: { enabled: false, motion: true, character: "ember" }, status: emptyMascotStatus() });
    await waitFor(() => expect(within(group).getByRole("radio", { name: "Ember" })).toHaveFocus());
  });

  it("scrolls to the anchored row and focuses its control", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const view = render(<RoutedSettingsView {...settingsViewProps({ target: { section: "chats", anchor: "terminal-font-size" } })} />);
    await waitFor(() => expect(screen.getByRole("slider", { name: "Terminal font size" })).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });

    view.rerender(<RoutedSettingsView {...settingsViewProps({ target: { section: "appearance", anchor: "interface-scale" } })} />);
    await waitFor(() => expect(within(screen.getByRole("radiogroup", { name: "Interface scale" })).getByRole("radio", { name: "Default" })).toHaveFocus());

    view.rerender(<RoutedSettingsView {...settingsViewProps({ target: { section: "chats", anchor: "ignore-whitespace" } })} />);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Ignore whitespace" })).toHaveFocus());
  });

  it("focuses a row without controls and leaves its look unchanged", async () => {
    render(<RoutedSettingsView {...settingsViewProps({ target: { section: "keyboard", anchor: "open-settings" } })} />);
    await waitFor(() => expect(document.querySelector<HTMLElement>('[data-setting-id="open-settings"]')).toHaveFocus());
    const row = document.querySelector<HTMLElement>('[data-setting-id="open-settings"]')!;
    expect(row).toHaveAttribute("tabindex", "-1");
    expect(row.className).toBe("setting-row");
  });

  it("keeps focus on a control when a snapshot arrives after the category is opened from the list", async () => {
    const view = render(<RoutedSettingsView {...settingsViewProps()} />);
    const category = settingsCategoryRow("Chats");
    category.focus();
    fireEvent.click(category);
    const wrap = await screen.findByRole("switch", { name: "Wrap long diff lines" });
    wrap.focus();
    view.rerender(<RoutedSettingsView {...settingsViewProps({ settings: { ...defaultSettings, wrapDiffs: false } })} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(wrap).toHaveFocus();
  });

  it("skips a hidden first control when it lands on the diagnostics for a selected incident", async () => {
    installFullBridge();
    const style = document.createElement("style");
    style.textContent = ".diagnostics-search { display: none; }";
    document.head.append(style);
    const tabIndex = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "tabIndex")!;
    const summaryTabIndex = vi.spyOn(HTMLElement.prototype, "tabIndex", "get").mockImplementation(function (this: HTMLElement) {
      return this.localName === "summary" && !this.hasAttribute("tabindex") ? 0 : tabIndex.get!.call(this);
    });
    try {
      render(<RoutedSettingsView {...settingsViewProps({
        target: { section: "help", anchor: "diagnostics-incidents", selection: { incidentId: "11111111-1111-4111-8111-111111111111" } },
      })} />);
      await waitFor(() => expect(screen.getByRole("button", { name: "Show all" })).toHaveFocus());
    } finally {
      summaryTabIndex.mockRestore();
      style.remove();
    }
  });

  it("focuses the row itself when its only control cannot take focus", async () => {
    const style = document.createElement("style");
    style.textContent = "[data-setting-id=\"terminal-font-size\"] input { display: none; }";
    document.head.append(style);
    try {
      render(<RoutedSettingsView {...settingsViewProps({ target: { section: "chats", anchor: "terminal-font-size" } })} />);
      await waitFor(() => expect(document.querySelector('[data-setting-id="terminal-font-size"]')).toHaveFocus());
    } finally {
      style.remove();
    }
  });

  it("keeps focus on Private Connect while its state loads", async () => {
    installFullBridge();
    let resolveState: (value: typeof privateConnectState) => void = () => undefined;
    const bridge = window.inertia as unknown as Record<string, unknown>;
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: new Proxy({}, {
        get: (_target, key: string) => key === "getPrivateConnectState"
          ? () => new Promise((resolve) => { resolveState = resolve; })
          : bridge[key],
      }),
    });
    render(<RoutedSettingsView {...settingsViewProps({ target: { section: "devices", anchor: "private-connect" } })} />);
    const row = (): HTMLElement => document.querySelector<HTMLElement>('[data-setting-id="private-connect"]')!;
    await waitFor(() => expect(row()).toHaveFocus());
    await act(async () => { resolveState(privateConnectState); });
    await waitFor(() => expect(screen.getByRole("button", { name: "Disable" })).toHaveFocus());
  });

  it("leaves focus where the user moved it while Private Connect loads", async () => {
    installFullBridge();
    let resolveState: (value: typeof privateConnectState) => void = () => undefined;
    const bridge = window.inertia as unknown as Record<string, unknown>;
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: new Proxy({}, {
        get: (_target, key: string) => key === "getPrivateConnectState"
          ? () => new Promise((resolve) => { resolveState = resolve; })
          : bridge[key],
      }),
    });
    render(<RoutedSettingsView {...settingsViewProps({ target: { section: "devices", anchor: "private-connect" } })} />);
    await waitFor(() => expect(document.querySelector('[data-setting-id="private-connect"]')).toHaveFocus());
    const back = screen.getByRole("button", { name: "Back to Settings" });
    back.focus();
    await act(async () => { resolveState(privateConnectState); });
    expect(await screen.findByRole("button", { name: "Disable" })).not.toHaveFocus();
    expect(back).toHaveFocus();
  });

  it("lands on a plain line in Provider updates when the provider has no update status", async () => {
    installFullBridge();
    render(<RoutedSettingsView {...settingsViewProps({
      target: { section: "agents", anchor: "provider-updates" },
      providers: [settingsProvider("codex", "Codex")],
    })} />);
    const row = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-setting-id="provider-updates"]');
    await waitFor(() => expect(row()).toHaveFocus());
    expect(row()).toHaveTextContent("No updates available.");
  });

  it("focuses the section title when the anchored row is hidden", async () => {
    const style = document.createElement("style");
    style.textContent = "[data-setting-id=\"terminal-font-size\"] { display: none; }";
    document.head.append(style);
    try {
      render(<RoutedSettingsView {...settingsViewProps({ target: { section: "chats", anchor: "terminal-font-size" } })} />);
      await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "Chats" })).toHaveFocus());
    } finally {
      style.remove();
    }
  });

  it("focuses the row itself when its control refuses focus", async () => {
    const focus = vi.spyOn(HTMLInputElement.prototype, "focus").mockImplementation(() => undefined);
    try {
      render(<RoutedSettingsView {...settingsViewProps({ target: { section: "chats", anchor: "terminal-font-size" } })} />);
      await waitFor(() => expect(document.querySelector('[data-setting-id="terminal-font-size"]')).toHaveFocus());
      expect(focus).toHaveBeenCalled();
    } finally {
      focus.mockRestore();
    }
  });

  it("falls back to the section title for an unknown anchor", async () => {
    render(<RoutedSettingsView {...settingsViewProps({ target: { section: "chats", anchor: "missing-row" } })} />);
    await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "Chats" })).toHaveFocus());
  });
});

describe("Settings render stability", () => {
  it("does not re-render the open section for equal snapshots or unrelated conversation updates", () => {
    const shells = [conversation("11111111-1111-4111-8111-111111111111"), conversation("22222222-2222-4222-8222-222222222222")];
    const props = (conversations: Conversation[], settings = { ...defaultSettings }) => settingsViewProps({
      target: { section: "appearance" },
      settings,
      providers: [],
      conversations: conversations.filter(({ archivedAt }) => archivedAt === null),
      maintenanceStatuses: new Map(),
      maintenanceOperations: new Map(),
    });
    const view = render(<RoutedSettingsView {...props(shells)} />);
    expect(themeLibraryRenders.count).toBe(1);

    view.rerender(<RoutedSettingsView {...props(shells.map((shell) => ({ ...shell })))} />);
    view.rerender(<RoutedSettingsView {...props(shells.map((shell) => ({ ...shell })))} />);
    expect(themeLibraryRenders.count).toBe(1);

    view.rerender(<RoutedSettingsView {...props([{ ...shells[0]!, status: "running", updatedAt: "2030-01-01T00:00:00.000Z" }, shells[1]!])} />);
    expect(themeLibraryRenders.count).toBe(1);

    view.rerender(<RoutedSettingsView {...props(shells, { ...defaultSettings, theme: "dark" })} />);
    expect(themeLibraryRenders.count).toBe(2);
  });
});
