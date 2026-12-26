import { describe, expect, it } from "vitest";

import { defaultSettings, type AppSettings, type ProviderInfo } from "../../src/shared/contracts";
import type { AppUpdateStatus } from "../../src/shared/desktop";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import {
  agentsSummary,
  appearanceSummary,
  customAgentsSummary,
  dataSummary,
  helpSummary,
  keyboardSummary,
  notificationsSummary,
  projectsSummary,
} from "../../src/renderer/src/components/settings/settingsSummaries";
import type { SettingsSectionContext } from "../../src/renderer/src/components/settings/settingsTypes";

function context(overrides: Partial<SettingsSectionContext> = {}): SettingsSectionContext {
  return {
    settings: defaultSettings,
    providers: [],
    backendProfiles: [],
    backendDefaults: [],
    regularProjects: [],
    appUpdateStatus: null,
    ...overrides,
  } as SettingsSectionContext;
}

function withSettings(settings: Partial<AppSettings>): SettingsSectionContext {
  return context({ settings: { ...defaultSettings, ...settings } });
}

function provider(overrides: Partial<ProviderInfo>): ProviderInfo {
  return { id: "codex", installState: "installed", authState: "authenticated", canRun: true, ...overrides } as ProviderInfo;
}

function update(overrides: Partial<AppUpdateStatus>): AppUpdateStatus {
  return { state: "current", currentVersion: "0.0.97", latestVersion: "0.0.97", ...overrides } as AppUpdateStatus;
}

describe("Settings category summaries", () => {
  it("names the appearance and the colour theme in use for it", () => {
    expect(appearanceSummary(context())).toBe("System · Inertia");
    expect(appearanceSummary(withSettings({ lightColorTheme: "inertia", darkColorTheme: "graphite" }))).toBe("System · Inertia / Graphite");
    expect(appearanceSummary(withSettings({ theme: "light", lightColorTheme: "ocean", darkColorTheme: "graphite" }))).toBe("Light · Ocean");
    expect(appearanceSummary(withSettings({ theme: "dark", lightColorTheme: "ocean", darkColorTheme: "graphite" }))).toBe("Dark · Graphite");
    expect(appearanceSummary(withSettings({ theme: "dark", darkCustomColor: "#336699" }))).toBe("Dark · Custom colour");
    expect(appearanceSummary(withSettings({ lightCustomColor: "#336699" }))).toBe("System · Custom colour / Inertia");
  });

  it("says which alerts and sounds are on", () => {
    const sound = { ...defaultSettings.completionSound, enabled: true };
    expect(notificationsSummary(withSettings({ desktopNotifications: false }))).toBe("Off");
    expect(notificationsSummary(withSettings({ desktopNotifications: false, completionSound: sound }))).toBe("Sound only");
    expect(notificationsSummary(withSettings({ desktopNotifications: true, notifyOnlyInBackground: false }))).toBe("Alerts on");
    expect(notificationsSummary(withSettings({ desktopNotifications: true, notifyOnlyInBackground: true }))).toBe("Alerts in background");
    expect(notificationsSummary(withSettings({ desktopNotifications: true, notifyOnlyInBackground: true, completionSound: sound })))
      .toBe("Alerts in background · Sound on");
  });

  it("counts the shortcuts that differ from the defaults", () => {
    expect(keyboardSummary(context())).toBe("Default shortcuts");
    expect(keyboardSummary(withSettings({ keybindings: { ...DEFAULT_APP_KEYBINDINGS, "new-chat": "h", "open-surface": "y" } }))).toBe("2 changed");
  });

  it("counts the providers that can run and says nothing before any is known", () => {
    expect(agentsSummary(context())).toBeNull();
    expect(agentsSummary(context({ providers: [provider({ authState: "unauthenticated", canRun: false })] }))).toBe("No provider ready");
    expect(agentsSummary(context({ providers: [provider({}), provider({ id: "claude", installState: "not-installed", canRun: false })] })))
      .toBe("1 provider ready");
    expect(agentsSummary(context({ providers: [provider({}), provider({ id: "claude" })] }))).toBe("2 providers ready");
  });

  it("counts what the user has and stays empty when there is nothing to count", () => {
    const items = <T>(count: number): T[] => Array.from({ length: count }, () => ({}) as T);
    expect(customAgentsSummary(context())).toBeNull();
    expect(customAgentsSummary(context({ customAgents: [] }))).toBeNull();
    expect(customAgentsSummary(context({ customAgents: items(1) }))).toBe("1 agent");
    expect(customAgentsSummary(context({ customAgents: items(3) }))).toBe("3 agents");
    expect(projectsSummary(context())).toBeNull();
    expect(projectsSummary(context({ regularProjects: items(1) }))).toBe("1 project");
    expect(projectsSummary(context({ regularProjects: items(4) }))).toBe("4 projects");
    expect(dataSummary(context())).toBeNull();
    expect(dataSummary(context({ archivedCount: 0 }))).toBeNull();
    expect(dataSummary(context({ archivedCount: 1 }))).toBe("1 archived chat");
    expect(dataSummary(context({ archivedCount: 12 }))).toBe("12 archived chats");
  });

  it("shows the running version until an update is offered", () => {
    expect(helpSummary(context())).toBeNull();
    expect(helpSummary(context({ appUpdateStatus: update({}) }))).toBe("Version 0.0.97");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "checking", latestVersion: null }) }))).toBe("Version 0.0.97");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "available", latestVersion: "0.0.98" }) }))).toBe("Update 0.0.98 available");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "downloading", latestVersion: "0.0.98" }) }))).toBe("Update 0.0.98 available");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "downloaded", latestVersion: "0.0.98" }) }))).toBe("Update 0.0.98 ready to install");
  });
});
