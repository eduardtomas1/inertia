import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";

import { SettingsView } from "../../src/renderer/src/components/SettingsView";
import type { SettingsTarget } from "../../src/renderer/src/lib/settingsTarget";
import { defaultSettings } from "../../src/shared/contracts";
import type { PrivateConnectStateView } from "../../src/shared/private-connect/protocol";
import { openSettingsCategory } from "./settings-view-fixtures";

let openTarget!: (target: SettingsTarget) => void;

function Routed({ target: initial = null, ...props }: ComponentProps<typeof SettingsView>): React.JSX.Element {
  const [target, setTarget] = useState(initial);
  openTarget = setTarget;
  return <SettingsView {...props} target={target} onNavigate={setTarget} />;
}

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

describe("Settings external section targets", () => {
  it("shows each target it is given and keeps the open category while other props change", async () => {
    const state: PrivateConnectStateView = {
      available: true,
      enabled: false,
      status: "off",
      statusMessage: null,
      externalUrl: null,
      diagnostics: { tailscale: "unknown", magicDns: "unknown", gatewayPort: null, servePort: null, externalUrl: null, mappingOwnership: "unknown", errorClass: null },
      activeSessions: 0,
      devices: [{
        id: "11111111-1111-4111-8111-111111111111",
        label: "Phone",
        preset: "monitor",
        scopes: ["private:read"],
        projectIds: ["22222222-2222-4222-8222-222222222222"],
        grants: [{
          projectId: "22222222-2222-4222-8222-222222222222",
          conversationIds: [],
          includeFutureConversations: true,
        }],
        createdAt: "2026-08-04T10:00:00.000Z",
        expiresAt: "2030-09-01T10:00:00.000Z",
        lastSeenAt: null,
        revokedAt: null,
      }],
      pendingPairings: [],
      invitation: null,
      notice: null,
    };
    const updatePrivateConnectDevice = vi.fn(async () => state);
    const getAppHealth = vi.fn(async () => ({
      sampledAt: "2026-09-26T10:00:00.000Z",
      totalMemoryBytes: 1_024,
      mainProcess: null,
      rendererProcesses: [],
      runtimeProcess: null,
      runtimePhase: "idle" as const,
      databaseBytes: 5 * 1_024 * 1_024,
      cacheBytes: null,
      temporaryAttachmentBytes: 0,
      warnings: [{ code: "cache" as const, message: "Browser cache storage could not be measured." }],
    }));
    let publishPrivateConnectState:
      | ((next: PrivateConnectStateView) => void)
      | null = null;
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPlatform: () => "darwin",
        getPrivateConnectState: vi.fn(async () => state),
        onPrivateConnectState: vi.fn((listener) => {
          publishPrivateConnectState = listener;
          return vi.fn();
        }),
        updatePrivateConnectDevice,
        getAppHealth,
        getBackendCredentialState: vi.fn(async () => ({
          profileId: "discord-release-webhook",
          hasSecret: false,
          maskedValue: null,
          credentialGeneration: null,
          storage: { available: true, provider: "keychain" as const, message: null },
        })),
      },
    });
    const providersTarget = { section: "agents" as const };
    const onUpdate = vi.fn(async () => undefined);
    const props: ComponentProps<typeof SettingsView> = {
      target: providersTarget,
      settings: defaultSettings,
      disabled: false,
      providers: [],
      backendProfiles: [],
      backendDefaults: [],
      projects: [],
      conversations: [],
      databaseBackup: {
        lastValidatedAt: "2026-08-03T10:15:00.000Z",
      },
      onUpdate,
      onSetDefaultModel: vi.fn(async () => undefined),
      onRestoreDefaults: vi.fn(async () => undefined),
      onConnectProvider: vi.fn(),
      onRefreshProvider: vi.fn(),
      maintenanceOperations: new Map(),
      maintenanceStatuses: new Map(),
      onRefreshProviderMaintenance: vi.fn(async () => undefined),
      onUpdateProvider: vi.fn(async () => undefined),
      onCancelProviderUpdate: vi.fn(async () => undefined),
      onOpenProviderUpdateInstructions: vi.fn(),
      onChooseCodexBinary: vi.fn(),
      onRevealRuntimeLogs: vi.fn(async () => ""),
      onCopyRuntimeDiagnosticReport: vi.fn(async () => ({
        copied: true,
        eventCount: 0,
      })),
      appUpdateStatus: null,
      checkingAppUpdate: false,
      onCheckAppUpdate: vi.fn(async () => undefined),
      onDownloadAppUpdate: vi.fn(async () => undefined),
      onCancelAppUpdateDownload: vi.fn(async () => undefined),
      onInstallAppUpdate: vi.fn(async () => undefined),
      onOpenAppRelease: vi.fn(async () => undefined),
      onUnarchive: vi.fn(),
      onLoadBackendProfile: vi.fn(),
      onCreateBackendProfile: vi.fn(),
      onUpdateBackendProfile: vi.fn(),
      onSetBackendCredential: vi.fn(),
      onClearBackendCredential: vi.fn(),
      onProbeBackendProfile: vi.fn(),
      onDiscoverBackendModels: vi.fn(async () => []),
      onDeleteBackendProfile: vi.fn(async () => undefined),
      onSetBackendDefault: vi.fn(async () => undefined),
      onClearBackendDefault: vi.fn(async () => undefined),
    };
    const view = render(<Routed {...props} />);
    expect(screen.getByRole("heading", { level: 2, name: "Agents" })).toHaveFocus();
    expect(screen.getByRole("heading", { level: 2, name: "Agents" }))
      .toHaveClass("settings-page-title");
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).not.toBeInTheDocument();

    openSettingsCategory("Chats");
    expect(screen.getByRole("heading", { level: 2, name: "Chats" })).toHaveFocus();
    expect(screen.getByRole("heading", { level: 2, name: "Chats" }))
      .toHaveClass("settings-page-title");
    const answerScrollSwitch = screen.getByRole("switch", {
      name: "Scroll to the start of new answers",
    });
    expect(answerScrollSwitch).toBeChecked();
    fireEvent.click(answerScrollSwitch);
    expect(onUpdate).toHaveBeenCalledWith({ autoScrollToFinalAnswer: false });
    view.rerender(<Routed {...props} disabled />);
    expect(screen.getByRole("heading", { level: 2, name: "Chats" })).toBeInTheDocument();

    view.rerender(<Routed {...props} />);
    act(() => openTarget({ section: "devices" }));
    expect(screen.getByRole("heading", {
      level: 2,
      name: "Devices & integrations",
    })).toHaveClass("settings-page-title");
    const phoneAccess = await screen.findByLabelText("Access Phone");
    fireEvent.change(phoneAccess, {
      target: { value: "collaborate" },
    });
    act(() => publishPrivateConnectState?.({
      ...state,
      devices: state.devices.map((device) => ({
        ...device,
        projectIds: [...device.projectIds],
        grants: device.grants.map((grant) => ({
          ...grant,
          conversationIds: [...grant.conversationIds],
        })),
      })),
    }));
    expect(phoneAccess).toHaveValue("collaborate");
    fireEvent.click(screen.getByRole("button", { name: "Save access" }));
    await waitFor(() => expect(updatePrivateConnectDevice).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: "11111111-1111-4111-8111-111111111111",
        preset: "collaborate",
        projectIds: ["22222222-2222-4222-8222-222222222222"],
      }),
    ));

    openSettingsCategory("Chats");
    view.rerender(<Routed {...props} disabled />);
    expect(screen.getByRole("heading", { level: 2, name: "Chats" })).toBeInTheDocument();

    view.rerender(<Routed {...props} />);
    act(() => openTarget({ section: "devices" }));
    expect(await screen.findByLabelText("Access Phone")).toBeVisible();

    expect(getAppHealth).not.toHaveBeenCalled();
    openSettingsCategory("Help");
    await waitFor(() => expect(getAppHealth).toHaveBeenCalledTimes(1));
    openSettingsCategory("Data");
    await waitFor(() => expect(getAppHealth).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/^Database 5\.0 MiB · Browser cache unavailable/u)).toBeVisible();
    expect(screen.getByText("Full local database backup")).toBeVisible();
    expect(screen.getByText("Chats, settings and attachment records, without secrets or attachment files.")).toBeVisible();
    expect(document.querySelector('[data-setting-id="database-backup"] .data-facts'))
      .toHaveTextContent(/^Last validated .+ · Every 1 hour · 5 copies, 512 MiB in total$/u);
    expect(document.querySelector('[data-setting-id="database-backup"] time')).not.toHaveAttribute("title");
    expect(screen.getByText("Portable conversation recovery export"))
      .toBeVisible();
    expect(screen.getByText("Project paths and messages as JSON, or optionally bundled with retained attachments. Imports create new supervised identities."))
      .toBeVisible();
    expect(screen.queryByText(/Provider credentials stay outside Inertia/u)).toBeNull();
  });
});
