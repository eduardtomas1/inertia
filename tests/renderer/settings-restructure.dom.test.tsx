import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsView } from "../../src/renderer/src/components/SettingsView";
import { COLOR_THEME_IDS, defaultSettings, type ModelBackendProfileView } from "../../src/shared/contracts";
import { modelSelectionSchema, providerNativeModelSelection } from "../../src/shared/model-routing";
import { RESTORE_DEFAULTS_DESCRIPTION } from "../../src/renderer/src/components/settings/RestoreDefaults";
import { RESTORE_DEFAULTS_KEEPS, RESTORE_DEFAULTS_RESETS } from "../../src/shared/restore-defaults";
import { setWorkingShelfEnabled, WORKING_SHELF_STORAGE_KEY } from "../../src/renderer/src/components/sidebar/sidebarPreferences";
import { modelRouteIdentityKey } from "../../src/renderer/src/utils/modelFavorites";
import { conversation } from "./composer-fixtures";
import { settingsProvider, settingsViewProps } from "./settings-view-fixtures";
import { backendView } from "./backend-view-fixtures";
import { archivedChatsProps, archivedLoader } from "./archived-chats-fixtures";

function row(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-setting-id="${id}"]`)!;
}

function teamProfile(): ModelBackendProfileView {
  return backendView<ModelBackendProfileView>({
    id: "custom:team",
    displayName: "Team gateway",
    harnessId: "codex-app-server",
    protocol: "openai-responses",
    authenticationMode: "none",
    source: "custom",
    enabled: true,
    configurationRevision: 2,
    endpointIdentity: "endpoint:team:2",
    preset: "custom",
    allowInsecureLocalhost: false,
    credentialGeneration: null,
    models: [{
      id: "team-model",
      displayName: "Team model",
      contextWindowTokens: 120_000,
      reasoningOptions: [{ value: "medium", label: "Medium", description: "Balanced reasoning" }],
      capabilities: [],
    }],
    routing: { mode: "simple", primaryModelId: "team-model" },
    capabilityHints: [],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    endpointHost: "team.example.test",
    authState: "not-required",
    connectionState: "connected",
    compatibility: {
      harnessId: "codex-app-server",
      backendProfileId: "custom:team",
      backendProtocol: "openai-responses",
      state: "partially-compatible",
      provenance: "probe",
      allowsModelSwitchWithinSession: false,
      reasonCode: "responses-probe-verified",
      reason: "The exact route was probed.",
    },
    latestProbe: null,
    canDelete: true,
    canDisable: true,
  });
}

const teamSelection = modelSelectionSchema.parse({
  harnessId: "codex-app-server",
  backendProfileId: "custom:team",
  backendProfileDisplayName: "Team gateway",
  backendConfigurationRevision: 2,
  modelId: "team-model",
  alias: "Team model",
  reasoningEffort: "medium",
  contextWindowOverride: 120_000,
  providerOptions: {},
  capabilities: [],
});

beforeEach(() => {
  Object.defineProperty(window, "inertia", {
    configurable: true,
    value: {
      getPlatform: () => "darwin",
      getAppHealth: vi.fn(async () => null),
      getBackendCredentialState: vi.fn(async () => ({
        profileId: "discord-release-webhook",
        hasSecret: true,
        maskedValue: "••••",
        credentialGeneration: null,
        storage: { available: true, provider: "keychain" as const, message: null },
      })),
      reportValidationDiagnostic: vi.fn(async () => null),
      sendDiscordReleaseInfo: vi.fn(async () => ({ sent: true, comparisonLimited: false })),
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

describe("Settings navigation landmark", () => {
  it("lists the ten sections in a labelled navigation landmark, grouped like T3", () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "appearance" } })} />);
    const navigation = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(navigation).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Appearance", "Chats", "Notifications", "Keyboard", "Agents", "Custom agents", "Projects", "Devices & integrations", "Data", "Help",
    ]);
    const groups = within(navigation).getAllByRole("group");
    expect(groups.map((group) => [group.getAttribute("aria-labelledby") && document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent,
      within(group).getAllByRole("button").map((button) => button.textContent)])).toEqual([
      ["Agents", ["Agents", "Custom agents"]],
      ["Code", ["Projects"]],
      ["Connections", ["Devices & integrations"]],
    ]);
    expect(within(groups[0]!).getByRole("button", { name: "Agents" })).not.toHaveAttribute("aria-current");
    const groupBlocks = navigation.querySelectorAll(":scope > .settings-navigation-group");
    expect(groupBlocks).toHaveLength(5);
    expect([...groupBlocks[0]!.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Appearance", "Chats", "Notifications", "Keyboard"]);
    expect(groupBlocks[0]).not.toHaveAttribute("role");
    expect([...groupBlocks[4]!.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Data", "Help"]);
  });

  it("names the section in a Settings breadcrumb bar instead of a content heading", async () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "keyboard" } })} />);
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
    const breadcrumb = document.querySelector<HTMLElement>(".settings-breadcrumb-bar .settings-breadcrumb")!;
    expect(breadcrumb).toHaveTextContent("Settings/Keyboard");
    expect(breadcrumb.querySelector(".settings-breadcrumb-separator")).toHaveAttribute("aria-hidden", "true");
    expect(within(breadcrumb).queryAllByRole("listitem")).toHaveLength(0);
    const heading = within(breadcrumb).getByRole("heading", { level: 2, name: "Keyboard" });
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(document.querySelector(".settings-content .settings-page-title")).toBeNull();
    expect(document.querySelector(".settings-breadcrumb-actions")).toBeNull();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", { name: "Help" }));
    await waitFor(() => expect(within(breadcrumb).getByRole("heading", { level: 2 })).toHaveTextContent("Help"));
    expect(document.querySelector(".settings-content")).toHaveClass("is-diagnostics");
  });
});

describe("New chats single home", () => {
  it("shows the effective custom backend default once and leaves no new-chat defaults in Agents", async () => {
    render(<SettingsView {...settingsViewProps({
      target: { section: "chats" },
      providers: [settingsProvider("codex", "Codex"), settingsProvider("claude", "Claude")],
      backendProfiles: [teamProfile()],
      backendDefaults: [{ scope: "global", projectId: null, selection: teamSelection, updatedAt: "2026-08-01T00:00:00.000Z" }],
      onLoadBackendProfile: vi.fn(async () => ({ ...teamProfile(), baseUrl: "https://team.example.test/v1" })),
    })} />);
    const model = screen.getByRole("combobox", { name: "Model" });
    expect(model).toHaveValue(modelRouteIdentityKey(teamSelection));
    expect((model as HTMLSelectElement).selectedOptions[0]).toHaveTextContent("Team model");
    expect(screen.getByRole("combobox", { name: "Reasoning" })).toHaveValue("medium");
    const newChatNames = ["Model", "Reasoning", "Work mode", "Access", "Where new chats run"];
    expect(within(screen.getByRole("region", { name: "New chats" })).getAllByRole("combobox")
      .map((select) => select.getAttribute("aria-label"))).toEqual(newChatNames);

    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    await screen.findByRole("heading", { name: "Accounts and API keys" });
    expect(screen.queryByRole("combobox", { name: /default/iu })).toBeNull();
    for (const name of newChatNames) expect(screen.queryByRole("combobox", { name })).toBeNull();
    expect(screen.queryByText("New chat defaults")).toBeNull();
  });

  it("writes a native choice and clears the custom backend default in one command with one saved notice", async () => {
    const onSetDefaultModel = vi.fn(async () => undefined);
    const onSetBackendDefault = vi.fn(async () => undefined);
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({
      target: { section: "chats" },
      providers: [settingsProvider("codex", "Codex"), settingsProvider("claude", "Claude")],
      backendProfiles: [teamProfile()],
      backendDefaults: [{ scope: "global", projectId: null, selection: teamSelection, updatedAt: "2026-08-01T00:00:00.000Z" }],
      onSetDefaultModel,
      onSetBackendDefault,
      onUpdate,
    })} />);
    const claudeDefault = modelRouteIdentityKey(providerNativeModelSelection({ providerId: "claude" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: claudeDefault } });
    await waitFor(() => expect(within(row("new-chat-model")).getByRole("status")).toHaveTextContent("Saved"));
    expect(onSetDefaultModel).toHaveBeenCalledExactlyOnceWith({ defaultProvider: "claude", defaultModel: "", defaultReasoningEffort: "" });
    expect(onSetBackendDefault).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
    expect([...document.querySelectorAll(".setting-status")].filter((status) => status.textContent)).toHaveLength(1);
  });

  it("sets a custom backend as the global default", async () => {
    const onSetBackendDefault = vi.fn(async () => undefined);
    const onSetDefaultModel = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({
      target: { section: "chats" },
      providers: [settingsProvider("codex", "Codex")],
      backendProfiles: [teamProfile()],
      onSetBackendDefault,
      onSetDefaultModel,
    })} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: modelRouteIdentityKey(teamSelection) } });
    await waitFor(() => expect(onSetBackendDefault).toHaveBeenCalledOnce());
    expect(onSetBackendDefault).toHaveBeenCalledWith(null, expect.objectContaining({ backendProfileId: "custom:team", modelId: "team-model" }));
    expect(onSetDefaultModel).not.toHaveBeenCalled();
  });

  it("keeps the model select enabled and focused while saving and reports a rejected save in its row", async () => {
    let fail!: (error: Error) => void;
    const onSetBackendDefault = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    render(<SettingsView {...settingsViewProps({
      target: { section: "chats" },
      providers: [settingsProvider("codex", "Codex")],
      backendProfiles: [teamProfile()],
      onSetBackendDefault,
    })} />);
    const model = screen.getByRole("combobox", { name: "Model" });
    const before = (model as HTMLSelectElement).value;
    model.focus();
    fireEvent.change(model, { target: { value: modelRouteIdentityKey(teamSelection) } });
    expect(model).toBeEnabled();
    expect(model).toHaveFocus();
    expect(model).toHaveValue(modelRouteIdentityKey(teamSelection));
    await act(async () => fail(new Error("The default could not be stored.")));
    expect(within(row("new-chat-model")).getByRole("alert")).toHaveTextContent("Couldn't save. Try again.");
    expect(model).toHaveValue(before);
  });

  it("marks reasoning unavailable and shows Model default when the model exposes no levels", () => {
    const onSetDefaultModel = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({
      target: { section: "chats" },
      providers: [settingsProvider("codex", "Codex")],
      onSetDefaultModel,
    })} />);
    const reasoning = screen.getByRole("combobox", { name: "Reasoning" });
    expect(reasoning).toHaveAttribute("aria-disabled", "true");
    expect(reasoning).toBeEnabled();
    expect(reasoning).toHaveValue("");
    expect(within(reasoning).getAllByRole("option").map((option) => option.textContent)).toEqual(["Model default"]);
    fireEvent.change(reasoning, { target: { value: "" } });
    expect(onSetDefaultModel).not.toHaveBeenCalled();
  });
});

describe("Projects", () => {
  it("shows project grouping and compact sidebar for all projects and no second new-chat location", async () => {
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "projects" }, onUpdate })} />);
    const grouping = await screen.findByRole("radiogroup", { name: "Group projects" });
    expect(within(grouping).getByRole("radio", { name: "Keep separate" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("switch", { name: "Compact sidebar" }));
    expect(onUpdate).toHaveBeenCalledWith({ compactSidebar: true });
    expect(screen.queryByRole("combobox", { name: /workspace/iu })).toBeNull();
    expect(screen.queryByText("Workspace default")).toBeNull();
  });
});

describe("Archived chats paging", () => {
  const archived = Array.from({ length: 45 }, (_, index) => ({
    ...conversation(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
    title: index % 2 === 0 ? `Even chat ${index}` : `Odd chat ${index}`,
    archivedAt: `2026-09-${String(1 + (index % 28)).padStart(2, "0")}T00:00:00.000Z`,
  }));

  it("shows twenty at a time newest first, moves focus to the first new chat and filters by title", async () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "data" }, ...archivedChatsProps(archived), providers: [settingsProvider("codex", "Codex")] })} />);
    const list = await screen.findByRole("list", { name: "Archived chats" });
    const titles = () => within(list).getAllByRole("listitem").map((item) => item.querySelector("strong")!.textContent);
    expect(titles()).toHaveLength(20);
    const expectedOrder = [...archived]
      .sort((left, right) => right.archivedAt!.localeCompare(left.archivedAt!) || left.id.localeCompare(right.id))
      .map(({ title }) => title);
    expect(titles()).toEqual(expectedOrder.slice(0, 20));
    expect(screen.getByText("Showing 20 of 45")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => expect(titles()).toEqual(expectedOrder.slice(0, 40)));
    expect(within(list).getAllByRole("button")[20]).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
    await waitFor(() => expect(titles()).toHaveLength(45));
    expect(screen.queryByRole("button", { name: /^Show \d+ more$/u })).toBeNull();

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter archived chats" }), { target: { value: "odd" } });
    expect(await screen.findByText("Showing 20 of 22")).toBeInTheDocument();
    const filtered = () => within(screen.getByRole("list", { name: "Archived chats" })).getAllByRole("listitem").map((item) => item.querySelector("strong")!.textContent);
    expect(filtered()).toHaveLength(20);
    expect(filtered().every((title) => title!.startsWith("Odd"))).toBe(true);
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter archived chats" }), { target: { value: "missing" } });
    expect(await screen.findByText("No archived chats match this filter.")).toBeInTheDocument();
  });

  it("asks the runtime for matching providers, reports a failed load and retries it", async () => {
    const chats = archived.slice(0, 3);
    const load = archivedLoader(chats);
    load.mockRejectedValueOnce(new Error("offline"));
    render(<SettingsView {...settingsViewProps({ target: { section: "data" }, archivedCount: 3, onLoadArchived: load,
      providers: [settingsProvider("codex", "Codex"), settingsProvider("claude", "Claude")] })} />);
    expect(await screen.findByText("Archived chats could not be loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Showing 3 of 3")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter archived chats" }), { target: { value: "cod" } });
    expect(await screen.findByText("Showing 3 of 3")).toBeInTheDocument();
    expect(load).toHaveBeenLastCalledWith({ query: "cod", providerIds: ["codex"], after: null, limit: 20 });
  });

  it("says so when nothing is archived", async () => {
    render(<SettingsView {...settingsViewProps({ target: { section: "data" } })} />);
    expect(await screen.findByText("No archived chats.")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox", { name: "Filter archived chats" })).toBeNull();
  });
});

describe("Discord release post", () => {
  it("asks before posting, keeps focus on Cancel and posts only after confirmation", async () => {
    render(<SettingsView {...settingsViewProps({
      target: { section: "devices" },
      settings: { ...defaultSettings, discordReleaseRepositoryUrl: "https://github.com/org/repo" },
    })} />);
    const post = await screen.findByRole("button", { name: "Post release to Discord…" });
    await waitFor(() => expect(post).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(post);
    const confirm = screen.getByRole("group", { name: "Confirm Discord post" });
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(window.inertia.sendDiscordReleaseInfo).not.toHaveBeenCalled();

    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Confirm Discord post" })).toBeNull();
    expect(post).toHaveFocus();
    expect(window.inertia.sendDiscordReleaseInfo).not.toHaveBeenCalled();

    fireEvent.click(post);
    fireEvent.click(screen.getByRole("button", { name: "Post to Discord" }));
    await waitFor(() => expect(window.inertia.sendDiscordReleaseInfo).toHaveBeenCalledExactlyOnceWith({ repositoryUrl: "https://github.com/org/repo" }));
  });

  it("cancels the confirmation with Escape without leaving Settings and returns focus after posting", async () => {
    render(<SettingsView {...settingsViewProps({
      target: { section: "devices" },
      settings: { ...defaultSettings, discordReleaseRepositoryUrl: "https://github.com/org/repo" },
    })} />);
    const post = await screen.findByRole("button", { name: "Post release to Discord…" });
    await waitFor(() => expect(post).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(post);
    const cancel = within(screen.getByRole("group", { name: "Confirm Discord post" })).getByRole("button", { name: "Cancel" });
    expect(fireEvent.keyDown(cancel, { key: "Escape" })).toBe(false);
    expect(screen.queryByRole("group", { name: "Confirm Discord post" })).toBeNull();
    expect(post).toHaveFocus();

    fireEvent.click(post);
    fireEvent.click(screen.getByRole("button", { name: "Post to Discord" }));
    await waitFor(() => expect(window.inertia.sendDiscordReleaseInfo).toHaveBeenCalledOnce());
    expect(post).toHaveFocus();
  });
});

describe("Section reset in the breadcrumb bar", () => {
  it("restores only the appearance settings after a confirmation and is unavailable at the defaults", async () => {
    const onUpdate = vi.fn(async () => undefined);
    const changed = { ...defaultSettings, theme: "light" as const, interfaceScale: "large" as const, compactSidebar: true, confirmDestructiveActions: true };
    const view = render(<SettingsView {...settingsViewProps({ target: { section: "appearance" }, settings: changed, onUpdate })} />);
    const bar = document.querySelector<HTMLElement>(".settings-breadcrumb-bar")!;
    const trigger = within(bar).getByRole("button", { name: "Restore appearance defaults" });
    expect(trigger).not.toHaveAttribute("aria-disabled");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const confirm = screen.getByRole("group", { name: "Confirm restore appearance defaults" });
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(confirm, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Confirm restore appearance defaults" })).toBeNull();
    expect(trigger).toHaveFocus();
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("group", { name: "Confirm restore appearance defaults" })).getByRole("button", { name: "Restore" }));
    await act(async () => undefined);
    expect(onUpdate).toHaveBeenCalledOnce();
    const update = (onUpdate.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(Object.keys(update).sort()).toEqual([
      "colorTheme", "darkColorTheme", "darkCustomColor", "interfaceScale", "lightColorTheme", "lightCustomColor",
      "mutedCustomColors", "responseDensity", "theme", "workingIndicator",
    ]);
    expect(update).toMatchObject({ lightColorTheme: defaultSettings.colorTheme, darkColorTheme: defaultSettings.colorTheme, lightCustomColor: null, darkCustomColor: null });
    expect(update.theme).toBe(defaultSettings.theme);
    expect(update.interfaceScale).toBe(defaultSettings.interfaceScale);
    expect(update).not.toHaveProperty("compactSidebar");
    expect(await within(bar).findByText("Defaults restored.")).toBeInTheDocument();
    view.rerender(<SettingsView {...settingsViewProps({ target: { section: "appearance" }, settings: { ...defaultSettings, compactSidebar: true }, onUpdate })} />);
    const atDefaults = within(bar).getByRole("button", { name: "Restore appearance defaults" });
    expect(atDefaults).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(atDefaults);
    expect(screen.queryByRole("group", { name: "Confirm restore appearance defaults" })).toBeNull();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it("offers the reset while only a per-appearance colour theme or custom colour differs from the defaults", () => {
    const onUpdate = vi.fn(async () => undefined);
    const props = (settings: typeof defaultSettings) => settingsViewProps({ target: { section: "appearance" }, settings, onUpdate });
    const view = render(<SettingsView {...props({ ...defaultSettings, lightColorTheme: defaultSettings.colorTheme, darkColorTheme: defaultSettings.colorTheme, lightCustomColor: null })} />);
    const trigger = () => screen.getByRole("button", { name: "Restore appearance defaults" });
    expect(trigger()).toHaveAttribute("aria-disabled", "true");
    const other = COLOR_THEME_IDS.find((id) => id !== defaultSettings.colorTheme)!;
    view.rerender(<SettingsView {...props({ ...defaultSettings, darkColorTheme: other })} />);
    expect(trigger()).not.toHaveAttribute("aria-disabled");
    view.rerender(<SettingsView {...props({ ...defaultSettings, lightCustomColor: "#336699" })} />);
    expect(trigger()).not.toHaveAttribute("aria-disabled");
  });

  it("closes the reset confirmation when focus leaves it", () => {
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "appearance" }, settings: { ...defaultSettings, theme: "light", confirmDestructiveActions: true }, onUpdate })} />);
    const trigger = screen.getByRole("button", { name: "Restore appearance defaults" });
    fireEvent.click(trigger);
    const confirm = screen.getByRole("group", { name: "Confirm restore appearance defaults" });
    const cancel = within(confirm).getByRole("button", { name: "Cancel" });
    fireEvent.blur(cancel, { relatedTarget: within(confirm).getByRole("button", { name: "Restore" }) });
    expect(screen.getByRole("group", { name: "Confirm restore appearance defaults" })).toBeInTheDocument();
    const elsewhere = within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", { name: "Chats" });
    fireEvent.blur(cancel, { relatedTarget: elsewhere });
    expect(screen.queryByRole("group", { name: "Confirm restore appearance defaults" })).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("restores at once when destructive actions need no confirmation, and other sections carry no reset", async () => {
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "appearance" }, settings: { ...defaultSettings, theme: "light", confirmDestructiveActions: false }, onUpdate })} />);
    const trigger = screen.getByRole("button", { name: "Restore appearance defaults" });
    expect(trigger).not.toHaveAttribute("aria-expanded");
    fireEvent.click(trigger);
    await act(async () => undefined);
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ theme: defaultSettings.theme }));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", { name: "Chats" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Restore appearance defaults" })).toBeNull());
    expect(document.querySelector(".settings-breadcrumb-actions")).toBeNull();
  });
});

describe("Restore defaults", () => {
  it("describes every restored group and every kept setting", () => {
    for (const { label } of RESTORE_DEFAULTS_RESETS) {
      if (label === "project grouping and the compact sidebar") continue;
      expect(RESTORE_DEFAULTS_DESCRIPTION).toContain(label);
    }
    expect(RESTORE_DEFAULTS_DESCRIPTION).toContain("project grouping, the compact sidebar, the Working section");
    for (const kept of RESTORE_DEFAULTS_KEEPS) expect(RESTORE_DEFAULTS_DESCRIPTION).toContain(kept);
  });

  it("states what it resets and keeps, asks first and runs the restore command", async () => {
    const onRestoreDefaults = vi.fn(async () => undefined);
    const onUpdate = vi.fn(async () => undefined);
    render(<SettingsView {...settingsViewProps({ target: { section: "data" }, onRestoreDefaults, onUpdate })} />);
    const restore = within(await screen.findByText(RESTORE_DEFAULTS_DESCRIPTION).then(() => row("restore-defaults")));
    fireEvent.click(restore.getByRole("button", { name: "Restore defaults…" }));
    expect(onRestoreDefaults).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("group", { name: "Confirm restore defaults" })).getByRole("button", { name: "Restore defaults" }));
    await act(async () => undefined);
    expect(onRestoreDefaults).toHaveBeenCalledOnce();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(await restore.findByText("Defaults restored.")).toBeInTheDocument();
  });

  it("turns the Working section back on with the other defaults and names it in the scope", async () => {
    setWorkingShelfEnabled(false);
    expect(window.localStorage.getItem(WORKING_SHELF_STORAGE_KEY)).toBe("off");
    let finish: () => void = () => undefined;
    const onRestoreDefaults = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<SettingsView {...settingsViewProps({ target: { section: "data" }, onRestoreDefaults })} />);
    expect(await screen.findByText(RESTORE_DEFAULTS_DESCRIPTION)).toHaveTextContent("the compact sidebar, the Working section");
    const restore = within(row("restore-defaults"));
    fireEvent.click(restore.getByRole("button", { name: "Restore defaults…" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Confirm restore defaults" })).getByRole("button", { name: "Restore defaults" }));
    await act(async () => undefined);
    expect(onRestoreDefaults).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem(WORKING_SHELF_STORAGE_KEY)).toBe("off");
    await act(async () => finish());
    expect(window.localStorage.getItem(WORKING_SHELF_STORAGE_KEY)).toBe("on");
    expect(await restore.findByText("Defaults restored.")).toBeInTheDocument();
  });

  it("keeps the Working section off when the restore command fails", async () => {
    setWorkingShelfEnabled(false);
    const onRestoreDefaults = vi.fn(async () => { throw new Error("offline"); });
    render(<SettingsView {...settingsViewProps({ target: { section: "data" }, onRestoreDefaults })} />);
    const restore = within(await screen.findByText(RESTORE_DEFAULTS_DESCRIPTION).then(() => row("restore-defaults")));
    fireEvent.click(restore.getByRole("button", { name: "Restore defaults…" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Confirm restore defaults" })).getByRole("button", { name: "Restore defaults" }));
    await act(async () => undefined);
    expect(onRestoreDefaults).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem(WORKING_SHELF_STORAGE_KEY)).toBe("off");
    setWorkingShelfEnabled(true);
  });
});
