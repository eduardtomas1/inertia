import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { defaultSettings, type Project } from "../../src/shared/contracts";
import type { CustomAgent } from "../../src/shared/custom-agents";
import type { AppUpdateStatus } from "../../src/shared/desktop";
import { DEFAULT_APP_KEYBINDINGS } from "../../src/shared/keybindings";
import type { PrivateConnectStateView } from "../../src/shared/private-connect/protocol";
import { defaultProjectPreferences } from "../../src/shared/project-preference-defaults";
import { INERTIA_VERSION } from "../../src/shared/version";
import { RoutedSettingsView, settingsCategoryRow, settingsProvider, settingsViewProps } from "./settings-view-fixtures";

function project(id: string, name: string, workspaceKind?: "scratch"): Project {
  return {
    id,
    name,
    path: `/workspace/${name.toLowerCase()}`,
    normalizedPath: `/workspace/${name.toLowerCase()}`,
    repositoryIdentity: null,
    repositoryRoot: `/workspace/${name.toLowerCase()}`,
    repositoryRelativePath: "",
    groupingMode: null,
    gitRepositoryLimit: 16,
    color: "#5661d8",
    status: "ready",
    createdAt: "2026-09-09T08:00:00.000Z",
    updatedAt: "2026-09-09T08:00:00.000Z",
    preferences: defaultProjectPreferences(),
    ...(workspaceKind ? { workspaceKind } : {}),
  };
}

function customAgent(id: string, name: string): CustomAgent {
  return {
    id,
    name,
    handle: name.toLowerCase(),
    description: "",
    icon: { kind: "symbol", name: "shield" },
    accent: "blue",
    blocks: [],
    skills: [],
    position: 0,
    revision: 1,
    createdAt: "2026-10-29T09:00:00.000Z",
    updatedAt: "2026-10-29T09:00:00.000Z",
  };
}

const updateOffered: AppUpdateStatus = {
  revision: 1,
  channel: "stable",
  state: "available",
  freshness: "fresh",
  delivery: "in-app",
  deliveryReason: null,
  installBlocker: null,
  progress: null,
  currentVersion: "0.0.97",
  latestVersion: "0.0.98",
  releaseUrl: null,
  checkedAt: "2030-01-01T00:00:00.000Z",
  lastAttemptedAt: "2030-01-01T00:00:00.000Z",
  message: "Inertia 0.0.98 is available.",
};

function rowNames(): (string | null)[] {
  return within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button")
    .map((row) => row.getAttribute("aria-label") ?? row.textContent);
}

describe("Settings category list", () => {
  it("names each category with its current value, including when there is nothing yet", () => {
    render(<RoutedSettingsView {...settingsViewProps()} />);
    expect(rowNames()).toEqual([
      "Appearance, System · Inertia",
      "Chats, Default model unavailable",
      "Notifications, Alerts on",
      "Keyboard, Default shortcuts",
      "Agents, No provider ready",
      "Custom agents, No custom agents",
      "Projects, No projects",
      "Devices & integrations, Private Connect unavailable",
      "Data, No archived chats",
      `Help, Version ${INERTIA_VERSION}`,
    ]);
    const appearance = settingsCategoryRow("Appearance");
    expect(appearance.querySelector(".settings-index-label")).toHaveTextContent("Appearance");
    expect(appearance.querySelector(".settings-index-summary")).toHaveTextContent("System · Inertia");
    expect(appearance.querySelectorAll("svg[aria-hidden='true']")).toHaveLength(2);
    for (const row of within(screen.getByRole("navigation", { name: "Settings sections" })).getAllByRole("button")) {
      expect(row.querySelector(".settings-index-summary")?.textContent).not.toBe("");
    }
  });

  it("shows what Private Connect is doing on the Devices row once its state arrives", async () => {
    const state = {
      available: true, enabled: true, status: "ready",
      devices: [{ revokedAt: null, expiresAt: "2999-01-01T00:00:00.000Z" }],
    } as PrivateConnectStateView;
    let publish: (next: PrivateConnectStateView) => void = () => undefined;
    let resolveState: (next: PrivateConnectStateView) => void = () => undefined;
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPrivateConnectState: () => new Promise<PrivateConnectStateView>((resolve) => { resolveState = resolve; }),
        onPrivateConnectState: (listener: (next: PrivateConnectStateView) => void) => {
          publish = listener;
          return () => undefined;
        },
      },
    });
    try {
      render(<RoutedSettingsView {...settingsViewProps()} />);
      const devices = settingsCategoryRow("Devices & integrations");
      expect(devices).toHaveAccessibleName("Devices & integrations, Checking Private Connect…");
      await act(async () => { resolveState(state); });
      expect(devices).toHaveAccessibleName("Devices & integrations, Private Connect on · 1 device");
      act(() => publish({ ...state, enabled: false, status: "off" }));
      expect(devices).toHaveAccessibleName("Devices & integrations, Private Connect off");
    } finally {
      Reflect.deleteProperty(window, "inertia");
    }
  });

  it("keeps the values current as settings and data change", () => {
    const view = render(<RoutedSettingsView {...settingsViewProps()} />);
    view.rerender(<RoutedSettingsView {...settingsViewProps({
      settings: {
        ...defaultSettings,
        theme: "dark",
        darkColorTheme: "graphite",
        desktopNotifications: false,
        completionSound: { ...defaultSettings.completionSound, enabled: true },
        keybindings: { ...DEFAULT_APP_KEYBINDINGS, "open-surface": "y" },
      },
      providers: [settingsProvider("codex", "Codex"), { ...settingsProvider("claude", "Claude"), authState: "unauthenticated", canRun: false }],
      projects: [
        project("11111111-1111-4111-8111-111111111111", "Studio"),
        project("22222222-2222-4222-8222-222222222222", "Website"),
        project("33333333-3333-4333-8333-333333333333", "Scratch", "scratch"),
      ],
      customAgents: [customAgent("44444444-4444-4444-8444-444444444444", "Reviewer")],
      archivedCount: 3,
      appUpdateStatus: updateOffered,
    })} />);
    const names = rowNames();
    expect(names[0]).toBe("Appearance, Dark · Graphite");
    expect(names[2]).toBe("Notifications, Sound only");
    expect(names[3]).toBe("Keyboard, 1 changed");
    expect(names[4]).toBe("Agents, 1 provider ready");
    expect(names[5]).toBe("Custom agents, 1 agent");
    expect(names[6]).toBe("Projects, 2 projects");
    expect(names[7]).toBe("Devices & integrations, Private Connect unavailable");
    expect(names[8]).toBe("Data, 3 archived chats");
    expect(names[9]).toBe("Help, Update 0.0.98 available");
  });

  it("shows the model new chats start with, the same one the Chats page selects", async () => {
    render(<RoutedSettingsView {...settingsViewProps({ providers: [settingsProvider("codex", "Codex"), settingsProvider("claude", "Claude")] })} />);
    const chats = settingsCategoryRow("Chats");
    const summary = chats.querySelector(".settings-index-summary")!.textContent;
    expect(summary).not.toBe("");
    expect(chats).toHaveAccessibleName(`Chats, ${summary}`);
    fireEvent.click(chats);
    const model = await screen.findByRole("combobox", { name: "Model" });
    expect((model as HTMLSelectElement).selectedOptions[0]).toHaveTextContent(summary!);
  });
});
