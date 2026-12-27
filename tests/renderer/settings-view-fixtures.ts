import { createElement, useState, type ComponentProps } from "react";
import { fireEvent, screen, within } from "@testing-library/react";
import { vi } from "vitest";

import { SettingsView } from "../../src/renderer/src/components/SettingsView";
import type { SettingsTarget } from "../../src/renderer/src/lib/settingsTarget";
import { defaultSettings, type ProviderInfo } from "../../src/shared/contracts";

export type SettingsViewProps = ComponentProps<typeof SettingsView>;

export function RoutedSettingsView({ target = null, ...props }: SettingsViewProps): React.JSX.Element {
  const requested = JSON.stringify(target);
  const [route, setRoute] = useState<{ requested: string; target: SettingsTarget | null }>({ requested, target });
  return createElement(SettingsView, {
    ...props,
    target: route.requested === requested ? route.target : target,
    onNavigate: (next) => setRoute({ requested, target: next }),
  });
}

export function settingsCategoryRow(label: string): HTMLElement {
  const name = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:,|$)`, "u");
  return within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("button", { name });
}

export function showSettingsIndex(): void {
  const back = screen.queryByRole("button", { name: "Back to Settings" });
  if (back) fireEvent.click(back);
}

export function openSettingsCategory(label: string): void {
  showSettingsIndex();
  fireEvent.click(settingsCategoryRow(label));
}

export function settingsProvider(id: "codex" | "claude", label: string): ProviderInfo {
  const metadata = {
    freshness: "unavailable" as const,
    provenance: null,
    updatedAt: null,
    lastAttemptedAt: null,
    refreshing: false,
  };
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
    metadataState: { models: metadata, rateLimits: metadata },
  };
}

export function settingsViewProps(
  overrides: Partial<SettingsViewProps> = {},
): SettingsViewProps {
  return {
    settings: defaultSettings,
    disabled: false,
    providers: [],
    backendProfiles: [],
    backendDefaults: [],
    projects: [],
    conversations: [],
    onUpdate: vi.fn(async () => undefined),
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
    onCopyRuntimeDiagnosticReport: vi.fn(async () => ({ copied: true, eventCount: 0 })),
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
    ...overrides,
  };
}
