import { afterEach, describe, expect, it, vi } from "vitest";

import { defaultSettings, type AppSettings, type ProviderInfo } from "../../src/shared/contracts";
import type { ModelBackendProfileView } from "../../src/shared/backend-profile-settings";
import type { AppUpdateStatus } from "../../src/shared/desktop";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import type { PrivateConnectDeviceView, PrivateConnectStateView } from "../../src/shared/private-connect/protocol";
import { INERTIA_VERSION } from "../../src/shared/version";
import {
  agentsSummary,
  appearanceSummary,
  chatsSummary,
  customAgentsSummary,
  dataSummary,
  devicesSummary,
  helpSummary,
  keyboardSummary,
  notificationsSummary,
  projectsSummary,
  type SettingsSummaryContext,
} from "../../src/renderer/src/components/settings/settingsSummaries";

function context(overrides: Partial<SettingsSummaryContext> = {}): SettingsSummaryContext {
  return {
    settings: defaultSettings,
    providers: [],
    backendProfiles: [],
    backendDefaults: [],
    regularProjects: [],
    appUpdateStatus: null,
    privateConnect: { state: null, error: null },
    ...overrides,
  } as SettingsSummaryContext;
}

function privateConnect(state: Partial<PrivateConnectStateView>): SettingsSummaryContext {
  return context({
    privateConnect: {
      state: { available: true, enabled: true, status: "ready", devices: [], ...state } as PrivateConnectStateView,
      error: null,
    },
  });
}

function device(overrides: Partial<PrivateConnectDeviceView> = {}): PrivateConnectDeviceView {
  return { revokedAt: null, expiresAt: "2026-12-01T00:00:00.000Z", ...overrides } as PrivateConnectDeviceView;
}

function withSettings(settings: Partial<AppSettings>): SettingsSummaryContext {
  return context({ settings: { ...defaultSettings, ...settings } });
}

function provider(overrides: Partial<ProviderInfo>): ProviderInfo {
  return { id: "codex", installState: "installed", authState: "authenticated", canRun: true, ...overrides } as ProviderInfo;
}

function apiKey(overrides: { enabled?: boolean } = {}): ModelBackendProfileView {
  return {
    authState: "configured",
    compatibility: { state: "unknown" },
    enabled: true,
    keyVerified: true,
    models: [],
    protocol: "anthropic-messages",
    authenticationMode: "api-key",
    source: "custom",
    ...overrides,
  } as unknown as ModelBackendProfileView;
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

  it("counts the providers that can run, none included", () => {
    expect(agentsSummary(context())).toBe("No provider ready");
    expect(agentsSummary(context({ providers: [provider({ authState: "unauthenticated", canRun: false })] }))).toBe("No provider ready");
    expect(agentsSummary(context({ providers: [provider({}), provider({ id: "claude", installState: "not-installed", canRun: false })] })))
      .toBe("1 provider ready");
    expect(agentsSummary(context({ providers: [provider({}), provider({ id: "claude" })] }))).toBe("2 providers ready");
  });

  it("counts the API keys that can run beside the providers", () => {
    const backendProfiles = [apiKey(), apiKey({ enabled: false })];
    expect(agentsSummary(context({ backendProfiles }))).toBe("1 API key ready");
    expect(agentsSummary(context({ providers: [provider({})], backendProfiles }))).toBe("1 provider and 1 API key ready");
  });

  it("says so when no model is available for new chats", () => {
    expect(chatsSummary(context())).toBe("Default model unavailable");
  });

  it("counts what the user has and says so when there is none", () => {
    const items = <T>(count: number): T[] => Array.from({ length: count }, () => ({}) as T);
    expect(customAgentsSummary(context())).toBe("No custom agents");
    expect(customAgentsSummary(context({ customAgents: [] }))).toBe("No custom agents");
    expect(customAgentsSummary(context({ customAgents: items(1) }))).toBe("1 agent");
    expect(customAgentsSummary(context({ customAgents: items(3) }))).toBe("3 agents");
    expect(projectsSummary(context())).toBe("No projects");
    expect(projectsSummary(context({ regularProjects: items(1) }))).toBe("1 project");
    expect(projectsSummary(context({ regularProjects: items(4) }))).toBe("4 projects");
    expect(dataSummary(context())).toBe("No archived chats");
    expect(dataSummary(context({ archivedCount: 0 }))).toBe("No archived chats");
    expect(dataSummary(context({ archivedCount: 1 }))).toBe("1 archived chat");
    expect(dataSummary(context({ archivedCount: 12 }))).toBe("12 archived chats");
  });

  describe("devices", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("follows Private Connect from loading to its paired devices", () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.parse("2026-11-01T00:00:00.000Z"));
      expect(devicesSummary(context())).toBe("Checking Private Connect…");
      expect(devicesSummary(context({ privateConnect: { state: null, error: "Private Connect is unavailable in this window." } })))
        .toBe("Private Connect unavailable");
      expect(devicesSummary(privateConnect({ available: false, enabled: false, status: "off" }))).toBe("Private Connect unavailable");
      expect(devicesSummary(privateConnect({ enabled: false, status: "off", devices: [device()] }))).toBe("Private Connect off");
      expect(devicesSummary(privateConnect({ status: "starting" }))).toBe("Private Connect starting…");
      expect(devicesSummary(privateConnect({ status: "error" }))).toBe("Private Connect needs attention");
      expect(devicesSummary(privateConnect({}))).toBe("Private Connect on · No devices");
      expect(devicesSummary(privateConnect({ devices: [device()] }))).toBe("Private Connect on · 1 device");
      expect(devicesSummary(privateConnect({
        devices: [device(), device(), device({ revokedAt: "2026-10-01T00:00:00.000Z" }), device({ expiresAt: "2026-10-15T00:00:00.000Z" })],
      }))).toBe("Private Connect on · 2 devices");
    });
  });

  it("shows the running version until an update is offered", () => {
    expect(helpSummary(context())).toBe(`Version ${INERTIA_VERSION}`);
    expect(helpSummary(context({ appUpdateStatus: update({}) }))).toBe("Version 0.0.97");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "checking", latestVersion: null }) }))).toBe("Version 0.0.97");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "available", latestVersion: "0.0.98" }) }))).toBe("Update 0.0.98 available");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "downloading", latestVersion: "0.0.98" }) }))).toBe("Update 0.0.98 available");
    expect(helpSummary(context({ appUpdateStatus: update({ state: "downloaded", latestVersion: "0.0.98" }) }))).toBe("Update 0.0.98 ready to install");
  });
});
