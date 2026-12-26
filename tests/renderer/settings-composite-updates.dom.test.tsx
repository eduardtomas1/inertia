import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { SettingsView } from "../../src/renderer/src/components/SettingsView";
import { loadDevicesSections } from "../../src/renderer/src/components/settings/sections/DevicesSettings";
import {
  defaultSettings,
  type ProviderInfo,
  type RuntimeLifecycleDiagnosticSnapshot,
} from "../../src/shared/contracts";
import type { AppUpdateStatus } from "../../src/shared/desktop";
import { INERTIA_VERSION } from "../../src/shared/version";
import { openSettingsCategory, RoutedSettingsView } from "./settings-view-fixtures";

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
});

function provider(id: "codex" | "claude", label: string): ProviderInfo {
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
    metadataState: {
      models: {
        freshness: "unavailable",
        provenance: null,
        updatedAt: null,
        lastAttemptedAt: null,
        refreshing: false,
      },
      rateLimits: {
        freshness: "unavailable",
        provenance: null,
        updatedAt: null,
        lastAttemptedAt: null,
        refreshing: false,
      },
    },
  };
}

function codexWithModels(): ProviderInfo {
  const codex = provider("codex", "Codex");
  return {
    ...codex,
    models: [{
      id: "gpt-5.6-sol",
      label: "GPT-5.6-Sol",
      description: "Default Codex model",
      isDefault: true,
      inputModalities: ["text"],
      reasoningOptions: [{
        value: "low",
        label: "Low",
        description: "Quick reasoning",
      }, {
        value: "xhigh",
        label: "Xhigh",
        description: "Deep reasoning",
      }],
      defaultReasoningEffort: "low",
    }, {
      id: "gpt-5.6-terra",
      label: "GPT-5.6-Terra",
      description: "Balanced Codex model",
      isDefault: false,
      inputModalities: ["text"],
      reasoningOptions: [{
        value: "medium",
        label: "Medium",
        description: "Balanced reasoning",
      }],
      defaultReasoningEffort: "medium",
    }],
    metadataState: {
      ...codex.metadataState,
      models: {
        freshness: "fresh",
        provenance: "provider",
        updatedAt: "2026-08-17T10:00:00.000Z",
        lastAttemptedAt: "2026-08-17T10:00:00.000Z",
        refreshing: false,
      },
    },
  };
}

function settingsProps(
  onUpdate: ComponentProps<typeof SettingsView>["onUpdate"],
): ComponentProps<typeof SettingsView> {
  return {
    settings: defaultSettings,
    disabled: false,
    providers: [provider("codex", "Codex"), provider("claude", "Claude")],
    backendProfiles: [],
    backendDefaults: [],
    projects: [],
    conversations: [],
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
}

async function openAgents(): Promise<void> {
  openSettingsCategory("Agents");
  await screen.findByRole("tab", { name: "Configuration" });
}

beforeAll(async () => {
  await loadDevicesSections();
});

describe("Settings composite updates", () => {
  it("keeps a newer indicator edit when an earlier save rejects", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    let rejectFirst!: (error: Error) => void;
    let resolveSecond!: () => void;
    const first = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
    const second = new Promise<void>((resolve) => { resolveSecond = resolve; });
    const onUpdate = vi.fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    const props = { ...settingsProps(onUpdate), target: { section: "appearance" as const } };
    const view = render(<RoutedSettingsView {...props} />);
    fireEvent.click(screen.getByRole("radio", { name: "Weaving" }));
    fireEvent.click(screen.getByRole("radio", { name: "Lilac" }));
    await act(async () => { rejectFirst(new Error("offline")); });
    expect(screen.getByRole("radio", { name: "Weaving" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Lilac" })).toHaveAttribute("aria-checked", "true");
    const saved = { ...defaultSettings.workingIndicator, style: "weaving" as const, color: "lilac" as const };
    expect(onUpdate).toHaveBeenLastCalledWith({ workingIndicator: saved });
    await act(async () => { resolveSecond(); });
    view.rerender(<RoutedSettingsView {...props} settings={{ ...defaultSettings, workingIndicator: saved }} />);
    // A later authoritative update must replace the acknowledged local draft.
    view.rerender(<RoutedSettingsView {...props} settings={{ ...defaultSettings, workingIndicator: { ...saved, style: "searching" } }} />);
    expect(screen.getByRole("radio", { name: "Searching" })).toHaveAttribute("aria-checked", "true");
  });

  it("shows a finite actionable lifecycle state without exposing owner identities", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPlatform: () => "linux",
        getAppHealth: vi.fn(async () => null),
        queryDiagnostics: vi.fn(async () => ({ records: [], events: [], capture: true, since: null, total: 0,
          nextOffset: null, persistence: "available", runtime: "ready", dropped: 0, revision: 1,
          currentIncidentIds: [], facets: { providerIds: [], projectIds: [] } })),
      },
    });
    const lifecycleDiagnostics: RuntimeLifecycleDiagnosticSnapshot = {
      schemaVersion: 1,
      capturedAt: "2030-01-01T00:00:05.000Z",
      runtimeStartedAt: "2030-01-01T00:00:00.000Z",
      runtimeUptimeMs: 5_000,
      runtimeGenerationHash: "123456789abc",
      buildMetadata: null,
      systemBootRelationship: "current",
      startupBlockerCodes: ["provider-cleanup-pending"],
      quarantineReason: null,
      cleanupProofMethod: "current-generation-lease",
      ownedResources: {
        providerRuns: 1,
        turns: 1,
        terminals: 0,
        workspaceRuns: 0,
        interactions: 1,
        maintenanceOperations: 0,
      },
      activeProviders: [],
      providerMaintenance: [],
      updateHandoffPhase: null,
      unresolvedTurnCount: 1,
      unresolvedInteractionCount: 1,
      actionableState: "waiting-for-provider-cleanup",
    };
    const properties = settingsProps(vi.fn(async () => undefined));
    const view = render(<RoutedSettingsView
      {...properties}
      lifecycleDiagnostics={lifecycleDiagnostics}
    />);
    openSettingsCategory("Help");

    const health = await screen.findByRole("group", { name: "Process health" });
    expect(health).toHaveTextContent("Waiting for provider cleanup · 1 active turn · 1 open interaction");
    expect(document.body).not.toHaveTextContent("conversation-secret-id");

    view.rerender(<RoutedSettingsView
      {...properties}
      lifecycleDiagnostics={{
        ...lifecycleDiagnostics,
        startupBlockerCodes: [],
        actionableState: "safe-and-ready",
        ownedResources: { ...lifecycleDiagnostics.ownedResources, providerRuns: 0, turns: 0, interactions: 0 },
        unconfirmedProviderCleanupCount: 2,
      }}
    />);
    expect(health).toHaveTextContent("Safe and ready · 0 active turns · 0 open interactions · Provider cleanup unconfirmed (2)");

    const blockedUpdate: AppUpdateStatus = {
      revision: 2,
      channel: "stable",
      state: "downloaded",
      freshness: "fresh",
      delivery: "in-app",
      deliveryReason: null,
      installBlocker: "active-work",
      progress: null,
      currentVersion: "1.2.3",
      latestVersion: "1.2.4",
      releaseUrl: null,
      checkedAt: "2030-01-01T00:00:00.000Z",
      lastAttemptedAt: "2030-01-01T00:00:00.000Z",
      message: "Finish active agent work before restarting to update.",
    };
    view.rerender(<RoutedSettingsView
      {...properties}
      lifecycleDiagnostics={{
        ...lifecycleDiagnostics,
        startupBlockerCodes: [],
        actionableState: "safe-and-ready",
      }}
      appUpdateStatus={blockedUpdate}
    />);
    expect(await screen.findByText(/Update blocked by active work/u)).toBeVisible();
  });

  it("keeps healthy local metrics visible beside bounded partial warnings", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPlatform: () => "darwin",
        getAppHealth: vi.fn(async () => ({
          sampledAt: "2030-01-02T03:04:05.000Z",
          totalMemoryBytes: 30 * 1_024 * 1_024,
          mainProcess: {
            pid: 10,
            cpuPercent: 1.2,
            memoryBytes: 10 * 1_024 * 1_024,
          },
          rendererProcesses: [{
            pid: 20,
            cpuPercent: 2.4,
            memoryBytes: 20 * 1_024 * 1_024,
          }],
          runtimeProcess: null,
          runtimePhase: "ready",
          databaseBytes: 4_096,
          cacheBytes: null,
          temporaryAttachmentBytes: 512,
          warnings: [{
            code: "cache",
            message: "Browser cache storage could not be measured.",
          }],
        })),
      },
    });
    render(<RoutedSettingsView {...settingsProps(vi.fn(async () => undefined))} />);
    openSettingsCategory("Data");

    const warning = await screen.findByText("Partial health data: Browser cache storage could not be measured.");
    expect(warning).toHaveAttribute("role", "status");
    expect(screen.getByText(/^Database 4\.0 KiB · Browser cache unavailable · Temporary attachments 512 B · Measured/u)).toBeVisible();
    expect(screen.queryByText(/Memory|Local service/u)).toBeNull();
  });

  it.each([
    ["darwin", "Open rollback v0.0.40", "Opened the verified Canary 0.0.40 rollback package."],
    ["linux", "Show rollback file v0.0.40", "Quit Canary and replace the active AppImage with the revealed file."],
  ] as const)("shows the isolated Canary channel and its %s rollback action", async (platform, action, message) => {
    const openCanaryRollback = vi.fn(async () => ({
      state: "ready" as const,
      version: "0.0.40",
      message,
    }));
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPlatform: () => platform,
        getCanaryRollbackStatus: vi.fn(async () => ({
          state: "ready" as const,
          version: "0.0.40",
          message: "Verified Canary 0.0.40 is retained for rollback.",
        })),
        openCanaryRollback,
      },
    });
    render(<RoutedSettingsView {...settingsProps(vi.fn(async () => undefined))} target={{ section: "help" }} appUpdateStatus={{
      revision: 1,
      channel: "canary",
      state: "current",
      freshness: "fresh",
      delivery: "in-app",
      deliveryReason: null,
      installBlocker: null,
      progress: null,
      currentVersion: "0.0.41",
      latestVersion: "0.0.41",
      releaseUrl: "https://github.com/eduardtomas1/inertia/releases/tag/canary-v0.0.41",
      checkedAt: "2030-01-01T00:00:00.000Z",
      lastAttemptedAt: "2030-01-01T00:00:00.000Z",
      message: "Inertia Canary is up to date.",
    }} />);

    expect(await screen.findByText(`Inertia Canary · v${INERTIA_VERSION}`)).toBeInTheDocument();
    expect(await screen.findByText("Canary rollback")).toBeInTheDocument();
    expect(await screen.findByText("Verified Canary 0.0.40 is retained for rollback."))
      .toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: action }));
    await waitFor(() => expect(openCanaryRollback).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("announces a sanitized application-update action failure", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    const props = settingsProps(vi.fn(async () => undefined));
    render(<RoutedSettingsView
      {...props}
      target={{ section: "help" }}
      appUpdateStatus={{
      revision: 1,
      channel: "stable",
        state: "available",
        freshness: "fresh",
        delivery: "in-app",
        deliveryReason: null,
        installBlocker: null,
        progress: null,
        currentVersion: "0.0.35",
        latestVersion: "0.0.36",
        releaseUrl: "https://github.com/eduardtomas1/inertia/releases/tag/v0.0.36",
        checkedAt: "2030-01-01T00:00:00.000Z",
        lastAttemptedAt: "2030-01-01T00:00:00.000Z",
        message: "Inertia 0.0.36 is available.",
      }}
      onDownloadAppUpdate={vi.fn(async () => {
        throw new Error("private transport detail");
      })}
    />);

    fireEvent.click(await screen.findByRole("button", { name: "Download" }));
    expect(await screen.findByText("The update download could not be started."))
      .toHaveAttribute("role", "alert");
  });

  it("shows the provider default once in Chats and saves the concrete provider default", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    const onSetDefaultModel = vi.fn(async () => undefined);
    const props = {
      ...settingsProps(vi.fn(async () => undefined)),
      providers: [codexWithModels()],
      onSetDefaultModel,
    };
    const view = render(<RoutedSettingsView {...props} target={{ section: "chats" }} />);

    const model = screen.getByRole("combobox", { name: "Model" });
    const reasoning = screen.getByRole("combobox", { name: "Reasoning" });
    expect(model).toHaveDisplayValue("Codex default");
    expect(reasoning).toHaveValue("");
    expect(reasoning).toHaveDisplayValue("Model default (Low)");

    const sol = [...(model as HTMLSelectElement).options].find((option) => option.textContent === "GPT-5.6-Sol")!;
    fireEvent.change(model, { target: { value: sol.value } });
    await waitFor(() => expect(onSetDefaultModel).toHaveBeenLastCalledWith({
      defaultProvider: "codex",
      defaultModel: "gpt-5.6-sol",
      defaultReasoningEffort: "",
    }));

    view.rerender(<RoutedSettingsView
      {...props}
      target={{ section: "chats" }}
      settings={{
        ...defaultSettings,
        defaultModel: "gpt-5.6-sol",
        defaultReasoningEffort: "xhigh",
      }}
    />);
    expect(model).toHaveValue(sol.value);
    expect(model).toHaveDisplayValue("GPT-5.6-Sol");
    expect(reasoning).toHaveValue("xhigh");
    expect(reasoning).toHaveDisplayValue("Xhigh");
  });

  it("opens providers in a selected master-detail editor with model metadata", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    render(<RoutedSettingsView
      {...settingsProps(vi.fn(async () => undefined))}
      providers={[codexWithModels(), provider("claude", "Claude")]}
    />);

    await openAgents();
    expect(screen.getByRole("button", { name: "Configure Codex" }))
      .toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("tab", { name: /Models/u }));
    expect(screen.getByText("GPT-5.6-Sol", { exact: true })).toBeVisible();
    expect(screen.getByText("gpt-5.6-terra", { exact: true })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Configure Claude" }));
    expect(screen.getByRole("tab", { name: "Configuration" }))
      .toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Account name"))
      .toHaveAttribute("placeholder", "Claude account");
  });

  it("shows bounded capability evidence for the exact provider installation", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "linux" },
    });
    const manifestDigest = "a".repeat(64);
    render(<RoutedSettingsView
      {...settingsProps(vi.fn(async () => undefined))}
      providers={[{
        ...codexWithModels(),
        capabilityContract: {
          schemaVersion: 1,
          harnessId: "codex-app-server",
          manifestDigest,
          installationVerified: true,
          installedVersion: "1.0.0",
          currentlyAvailableCount: 23,
          declaredCapabilityCount: 28,
          hostToolBridgeAvailable: true,
        },
      }]}
    />);

    await openAgents();
    const contract = await screen.findByLabelText("Codex capability contract");
    const details = contract.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(within(details).getByText("Details")).toBeInTheDocument();
    expect(contract).toHaveTextContent("Verified for 1.0.0");
    expect(contract).toHaveTextContent(
      "23 of 28 declared capabilities are available now.",
    );
    expect(within(contract).getByText("codex-app-server")).toHaveAttribute(
      "title",
      manifestDigest,
    );
    expect(contract).not.toHaveTextContent(manifestDigest);
    expect(screen.queryByText("Capability contract")).not.toBeInTheDocument();
  });

  it("expands model-aware capability reasons without exposing private configuration", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true, value: { getPlatform: () => "linux" },
    });
    render(<RoutedSettingsView
      {...settingsProps(vi.fn(async () => undefined))}
      providers={[{
        ...codexWithModels(),
        capabilityContract: {
          schemaVersion: 1, harnessId: "codex-app-server", manifestDigest: "a".repeat(64),
          installationVerified: true, installedVersion: "1.0.0",
          currentlyAvailableCount: 1, declaredCapabilityCount: 5, hostToolBridgeAvailable: false,
          capabilities: [
            { id: "images", state: "available" },
            { id: "performance-modes", state: "negotiation-required" },
            { id: "subagent-stop", state: "unsupported" },
            { id: "host-tool-bridge", state: "configuration-required" },
            { id: "rate-limits", state: "installation-unverified" },
          ],
        },
      }]}
    />);
    await openAgents();
    const contract = await screen.findByLabelText("Codex capability contract");
    const details = contract.closest("details")!;
    const summary = within(details).getByText("Details");
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(details).toHaveAttribute("open");
    expect(screen.getByText("Images").closest("li")).toHaveTextContent("Ready");
    expect(screen.getByText("Response speed").closest("li"))
      .toHaveTextContent("Checked when a chat starts");
    expect(screen.getByText("Stop a subagent").closest("li"))
      .toHaveTextContent("Not supported by this connection");
    expect(screen.getByText("Manage Inertia chats").closest("li")).toHaveTextContent("Needs setup");
    expect(screen.getByText("Account limits").closest("li")).toHaveTextContent("Verify installation");
    expect(details).toHaveTextContent("Availability can also depend on the model");
  });

  it("moves provider detail tabs with the composite keyboard pattern", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    render(<RoutedSettingsView
      {...settingsProps(vi.fn(async () => undefined))}
      providers={[codexWithModels()]}
    />);

    await openAgents();
    const configuration = screen.getByRole("tab", {
      name: "Configuration",
    });
    configuration.focus();
    fireEvent.keyDown(configuration, { key: "ArrowRight" });

    const models = screen.getByRole("tab", { name: /Models/u });
    expect(document.activeElement).toBe(models);
    expect(models).toHaveAttribute("aria-selected", "true");
    expect(models).toHaveAttribute("tabindex", "0");
    expect(configuration).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("tabpanel"))
      .toHaveAttribute("aria-labelledby", "provider-settings-models-tab");

    fireEvent.keyDown(models, { key: "Home" });
    expect(document.activeElement).toBe(configuration);
    expect(configuration).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "provider-settings-configuration-tab",
    );
  });

  it("keeps the Discord webhook in privileged credential storage", async () => {
    const getBackendCredentialState = vi.fn(async () => ({
      profileId: "discord-release-webhook",
      hasSecret: false,
      maskedValue: null,
      credentialGeneration: null,
      storage: { available: true, provider: "keychain" as const, message: null },
    }));
    const setBackendCredential = vi.fn(async () => ({
      profileId: "discord-release-webhook",
      hasSecret: true,
      maskedValue: "••••••••" as const,
      credentialGeneration: "webhook-generation",
      storage: { available: true, provider: "keychain" as const, message: null },
    }));
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPlatform: () => "darwin",
        getBackendCredentialState,
        setBackendCredential,
        clearBackendCredential: vi.fn(),
      },
    });
    const onUpdate = vi.fn(async () => undefined);
    render(<RoutedSettingsView
      {...settingsProps(onUpdate)}
      providers={[codexWithModels(), provider("claude", "Claude")]}
    />);

    openSettingsCategory("Devices & integrations");
    await waitFor(() => expect(getBackendCredentialState).toHaveBeenCalledWith({
      profileId: "discord-release-webhook",
    }));
    const repository = screen.getByLabelText("Repository URL");
    expect(repository).toHaveValue("");

    fireEvent.change(repository, {
      target: {
        value: "https://github.com/eduardtomas1/inertia",
      },
    });
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.blur(repository);

    expect(onUpdate).toHaveBeenLastCalledWith({
      discordReleaseRepositoryUrl: "https://github.com/eduardtomas1/inertia",
    });

    const webhook = screen.getByLabelText("Webhook URL");
    expect(webhook).toHaveValue("");

    fireEvent.change(webhook, {
      target: {
        value: "https://discord.com/api/webhooks/test/token",
      },
    });
    expect(onUpdate).not.toHaveBeenCalledWith(expect.objectContaining({
      discordWebhookUrl: expect.anything(),
    }));
    fireEvent.click(screen.getByRole("button", { name: "Save webhook" }));
    await waitFor(() => expect(setBackendCredential).toHaveBeenCalledWith({
      profileId: "discord-release-webhook",
      secret: "https://discord.com/api/webhooks/test/token",
    }));
    expect(webhook).toHaveValue("");
    expect(webhook).toHaveAttribute("placeholder", "••••••••");
    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Reasoning")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post release to Discord…" })).not.toHaveAttribute("aria-disabled");
  });

  it("sends the latest release info to Discord", async () => {
    const sendDiscordReleaseInfo = vi.fn(async () => ({ sent: true as const, comparisonLimited: false }));
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: {
        getPlatform: () => "darwin",
        getBackendCredentialState: vi.fn(async () => ({
          profileId: "discord-release-webhook",
          hasSecret: true,
          maskedValue: "••••••••" as const,
          credentialGeneration: "webhook-generation",
          storage: { available: true, provider: "keychain" as const, message: null },
        })),
        setBackendCredential: vi.fn(),
        clearBackendCredential: vi.fn(),
        sendDiscordReleaseInfo,
      },
    });
    render(<RoutedSettingsView
      {...settingsProps(vi.fn(async () => undefined))}
      providers={[codexWithModels(), provider("claude", "Claude")]}
      settings={{
        ...defaultSettings,
        discordReleaseRepositoryUrl: "https://github.com/eduardtomas1/inertia",
      }}
    />);

    openSettingsCategory("Devices & integrations");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Post release to Discord…" })).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getByRole("button", { name: "Post release to Discord…" }));
    expect(sendDiscordReleaseInfo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Post to Discord" }));

    await waitFor(() =>
      expect(sendDiscordReleaseInfo).toHaveBeenCalledWith({
        repositoryUrl: "https://github.com/eduardtomas1/inertia",
      }));
    expect(await screen.findByText("Discord confirmed delivery of the release info."))
      .toHaveAttribute("role", "status");
  });

  it("preserves a dirty alias through an equivalent snapshot refresh", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    const onUpdate = vi.fn(async () => undefined);
    const props = settingsProps(onUpdate);
    const view = render(<RoutedSettingsView {...props} />);
    await openAgents();
    const alias = screen.getAllByLabelText("Account name")[0]!;
    alias.focus();
    expect(alias).toHaveFocus();
    fireEvent.change(alias, { target: { value: "Unsaved Codex name" } });

    view.rerender(
      <RoutedSettingsView
        {...props}
        settings={{
          ...defaultSettings,
          providerIdentityLabels: {},
        }}
      />,
    );

    expect(alias).toHaveValue("Unsaved Codex name");
    expect(alias).toHaveFocus();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("merges rapid alias and shortcut edits before a snapshot round trip", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    const onUpdate = vi.fn(async () => undefined);
    render(<RoutedSettingsView {...settingsProps(onUpdate)} />);

    await openAgents();
    const codexAlias = screen.getByLabelText("Account name");
    fireEvent.change(codexAlias, { target: { value: "Team Codex" } });
    fireEvent.blur(codexAlias);
    fireEvent.click(screen.getByRole("button", { name: "Configure Claude" }));
    const claudeAlias = screen.getByLabelText("Account name");
    fireEvent.change(claudeAlias, { target: { value: "Team Claude" } });
    fireEvent.blur(claudeAlias);

    expect(onUpdate).toHaveBeenLastCalledWith({
      providerIdentityLabels: {
        codex: "Team Codex",
        claude: "Team Claude",
      },
    });

    onUpdate.mockClear();
    openSettingsCategory("Keyboard");
    fireEvent.change(screen.getByLabelText("Search everything key"), {
      target: { value: "u" },
    });
    fireEvent.change(screen.getByLabelText("New chat key"), {
      target: { value: "h" },
    });

    expect(onUpdate).toHaveBeenLastCalledWith({
      keybindings: {
        ...defaultSettings.keybindings,
        search: "u",
        "new-chat": "h",
      },
    });
  });

  it("clears a rejected alias draft so the same value can be retried", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    const onUpdate = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined);
    render(<RoutedSettingsView {...settingsProps(onUpdate)} />);
    await openAgents();
    const alias = screen.getAllByLabelText("Account name")[0]!;

    fireEvent.change(alias, { target: { value: "Team Codex" } });
    fireEvent.blur(alias);
    await waitFor(() => expect(alias).toHaveValue(""));

    fireEvent.change(alias, { target: { value: "Team Codex" } });
    fireEvent.blur(alias);
    expect(onUpdate).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenLastCalledWith({
      providerIdentityLabels: { codex: "Team Codex" },
    });
  });

  it("preserves aliases edited while an earlier save is rejecting", async () => {
    Object.defineProperty(window, "inertia", {
      configurable: true,
      value: { getPlatform: () => "darwin" },
    });
    let rejectSave = (_error: Error): void => {
      throw new Error("The alias save did not start.");
    };
    const onUpdate = vi.fn(() => new Promise<void>((_resolve, reject) => {
      rejectSave = reject;
    }));
    render(<RoutedSettingsView {...settingsProps(onUpdate)} />);
    await openAgents();
    const alias = screen.getByLabelText("Account name");

    fireEvent.change(alias, { target: { value: "Saving Codex" } });
    fireEvent.blur(alias);
    expect(onUpdate).toHaveBeenCalledOnce();

    fireEvent.change(alias, { target: { value: "New Codex draft" } });
    await act(async () => {
      rejectSave(new Error("offline"));
    });

    expect(alias).toHaveValue("New Codex draft");
    fireEvent.click(screen.getByRole("button", { name: "Configure Claude" }));
    fireEvent.change(screen.getByLabelText("Account name"), {
      target: { value: "New Claude draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Configure Codex" }));
    expect(screen.getByLabelText("Account name")).toHaveValue("New Codex draft");
    fireEvent.click(screen.getByRole("button", { name: "Configure Claude" }));
    expect(screen.getByLabelText("Account name")).toHaveValue("New Claude draft");
    expect(onUpdate).toHaveBeenCalledOnce();
  });
});
