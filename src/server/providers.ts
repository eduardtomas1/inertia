import { acquireProviderRunInstallation } from "./provider/provider-run-installation";
import { CursorSdkController } from "./provider/cursor-sdk-controller";
import type { CursorSdkStatus } from "./provider/cursor-sdk-service";
import { codexUsageContext, readManagedAntigravityUsage, readManagedClaudeUsage, readManagedOpenCodeAccount, type CodexControlContext } from "./provider/usage-context";
import { randomUUID } from "node:crypto";

import type { AgentApprovalDecision } from "./provider/interactions";
import type { ProviderAuthMethod } from "../shared/provider";
import {
  CURSOR_ACP_TERMINAL_RESUME_VERIFIED_VERSION,
  cursorVersionHasVerifiedAcpTerminalResume,
} from "../shared/provider-terminal-resume";
import { type BackendCompatibilityProbeResult } from "../shared/backend-probe";
import {
  modelBackendProfileSchema,
  providerNativeBackendProfile,
  type HarnessBackendCompatibility,
  type ModelBackendProfile,
  type ModelSelection,
} from "../shared/model-routing";
import { providerChildEnvironment, providerEnvironment } from "./environment";
import { validateProviderRunInput } from "./provider/adapters";
import {
  AgentHarnessRegistry,
  createDefaultAgentHarnessRegistry,
} from "./provider/agent-harness-registry";
import type {
  ProviderCapabilityId,
} from "./provider/capability-manifest";
import type {
  AgentHarnessId,
  SubagentBackgroundResult,
  SubagentStopOutcome,
} from "./provider/agent-harness";
import { prepareProviderAuthLaunch } from "./provider/auth-launch";
import { PROVIDERS, PROVIDER_INFO } from "./provider/catalog";
import {
  PROVIDER_IDS,
  ProviderRuntimeError,
  type ProviderAuthLaunch,
  type ProviderDetection,
  type ProviderId,
  type ProviderGoalMutation,
  type ProviderGoalSnapshot,
  type ProviderCompactionResult,
  type ProviderManagerOptions,
  type ProviderRunCallbacks,
  type ProviderRunInput,
  type ProviderRunResult,
  type ProviderSteerInput,
} from "./provider/contracts";
import { detectProvider } from "./provider/discovery";
import { openCodePureIsolationProbeWithDataDirectory } from "./provider/opencode-pure-isolation";
import { resolveModelRoute } from "./provider/model-route-resolution";
import type {
  ProviderInstallationReadContext,
  ProviderManagerDetectionOptions,
  ProviderManagerMetadataRequestOptions,
  ResolvedModelRoute,
} from "./provider/provider-manager-types";
import { detectAllProviders, type DetectAllProvidersOptions } from "./provider/detect-all-providers";
import {
  ProviderMetadataCache,
  type ProviderMetadata,
} from "./provider/metadata";
import { discoverClaudeSkills, discoverPiSkills } from "./provider/native-skill-discovery";
import { executeNativeConversation, type NativeConversationExecutionContext } from "./provider/native-conversation-service";
import type { NativeConversationRequest, NativeConversationResult } from "./provider/native-conversation-operations";
import type { ProviderSlashCommand } from "../shared/contracts";
import { ProviderCommandCatalog, type ProviderCommandScope } from "./provider/provider-command-catalog";
import {
  canonicalProviderExecutable,
  ProviderInstallationAdmissionError,
  ProviderInstallationLeaseCoordinator,
  type ProviderInstallationIdentity,
  type ProviderInstallationVerificationAuthority,
} from "./provider/installation-lease";
import {
  ProviderManagerInstallationAuthority,
} from "./provider/provider-manager-installation";
import {
  ProviderInstallationRecovery,
  type ProviderInstallationEvent,
} from "./provider/provider-installation-recovery";
import { ProviderCapabilityAuthority } from
  "./provider/provider-capability-authority";
import { verifyProviderInstallationConformance } from "./provider/installation-conformance";
import {
  admittedCustomBackendCapabilities,
  admittedCustomBackendProbeEvidence,
  recordBackendProbeEvidence,
} from
  "./provider/custom-backend-probe-admission";
import { ProviderCleanupLedger, providerCleanupUnconfirmedError } from "./provider/provider-cleanup-ledger";
import {
  ProviderRunCoordinator,
  type OwnedProviderStopResult,
} from "./provider/run-coordinator";
import {
  DEFAULT_PROVIDER_CANCEL_GRACE_MS,
  drainBeforeShutdownReserve,
} from "./provider/run-cleanup-settlement";
import {
  providerTerminalResumeLaunch,
  type ProviderTerminalResumeLaunch,
} from "./provider/terminal-resume";

export { PROVIDERS, PROVIDER_INFO, PROVIDER_IDS, ProviderRuntimeError, detectProvider };
export { AgentHarnessRegistry };
export type { OwnedProviderStopResult } from "./provider/run-coordinator";
export type * from "./provider/agent-harness";
export type * from "./provider/contracts";
export type * from "./provider/provider-manager-types";
const PRODUCTION_MANAGER_CONSTRUCTION = Symbol("production-provider-manager");
const TEST_MANAGER_CONSTRUCTION = Symbol("test-provider-manager");
type ProviderManagerConstructionAuthority =
  | typeof PRODUCTION_MANAGER_CONSTRUCTION
  | typeof TEST_MANAGER_CONSTRUCTION;

type ProviderManagerConstructionOptions = ProviderManagerOptions & {
  metadataCache?: ProviderMetadataCache;
  detectProvider?: typeof detectProvider;
  installationLeases?: ProviderInstallationLeaseCoordinator;
  installationOperationId?: () => string;
};

type ProductionProviderManagerOptions =
  ProviderManagerConstructionOptions & {
    installationLeases: ProviderInstallationLeaseCoordinator;
    conversationProviderGate: NonNullable<ProviderManagerOptions["conversationProviderGate"]>;
  };

export class ProviderManager {
  private readonly commands: Partial<Record<ProviderId, string>>;
  private readonly dataDirectory?: string;
  private readonly resolvedCommands = new Map<ProviderId, string>();
  private readonly commandCatalog: ProviderCommandCatalog;
  private readonly updateRequirements = new Map<ProviderId, string>();
  private readonly cancelGraceMs: number;
  private readonly cursorSdkController: CursorSdkController;
  private readonly harnessRegistry: AgentHarnessRegistry;
  private readonly metadataCache: ProviderMetadataCache;
  private readonly detectProviderImplementation: typeof detectProvider;
  private readonly lifetimeSignal: AbortSignal;
  private readonly ownedLifetimeAbort?: AbortController;
  private readonly auxiliaryOperations = new Set<Promise<unknown>>();
  private shutdownDeadlineAt: number | null = null;
  private readonly backendProfiles = new Map<string, ModelBackendProfile>();
  private readonly backendCompatibilities = new Map<string, HarnessBackendCompatibility>();
  private readonly backendProbeResults = new Map<string, BackendCompatibilityProbeResult>();
  private readonly backendProbeNow: () => Date;
  private readonly protectedBackendProfileIds = new Set<string>();
  private readonly resolveBackendLaunchOptions: ProviderManagerOptions["resolveBackendLaunchOptions"];
  private readonly conversationProviderGate: ProviderManagerOptions["conversationProviderGate"];
  private readonly installationLeases?: ProviderInstallationLeaseCoordinator;
  private readonly installationAuthority: ProviderManagerInstallationAuthority;
  private readonly installationRecovery: ProviderInstallationRecovery;
  private readonly capabilityAuthority: ProviderCapabilityAuthority;
  private readonly runCoordinator: ProviderRunCoordinator;
  private processEnvironment: NodeJS.ProcessEnv | undefined;
  private readonly auxiliaryCleanupUnconfirmed = new ProviderCleanupLedger();

  static createProduction(
    options: ProductionProviderManagerOptions,
    harnessRegistry: AgentHarnessRegistry = createDefaultAgentHarnessRegistry(),
  ): ProviderManager {
    if (!options.installationLeases) {
      throw new Error(
        "Production ProviderManager construction requires installation authority.",
      );
    }
    if (!options.conversationProviderGate) {
      throw new Error("Production ProviderManager construction requires a conversation provider gate.");
    }
    return new ProviderManager(
      options,
      harnessRegistry,
      PRODUCTION_MANAGER_CONSTRUCTION,
    );
  }

  /**
   * Explicit compatibility seam for isolated tests that do not model provider
   * installation ownership. It cannot be used by a non-test runtime.
   */
  static createForTests(
    options: ProviderManagerConstructionOptions = {},
    harnessRegistry: AgentHarnessRegistry = createDefaultAgentHarnessRegistry(),
  ): ProviderManager {
    if (process.env.NODE_ENV !== "test") {
      throw new Error(
        "ProviderManager.createForTests is available only in a test runtime.",
      );
    }
    return new ProviderManager(
      options,
      harnessRegistry,
      TEST_MANAGER_CONSTRUCTION,
    );
  }

  private constructor(
    options: ProviderManagerConstructionOptions,
    harnessRegistry: AgentHarnessRegistry,
    constructionAuthority: ProviderManagerConstructionAuthority,
  ) {
    if (
      constructionAuthority !== PRODUCTION_MANAGER_CONSTRUCTION
      && constructionAuthority !== TEST_MANAGER_CONSTRUCTION
    ) {
      throw new Error("ProviderManager construction authority is invalid.");
    }
    if (
      constructionAuthority === PRODUCTION_MANAGER_CONSTRUCTION
      && !options.installationLeases
    ) {
      throw new Error(
        "Production ProviderManager construction requires installation authority.",
      );
    }
    this.cursorSdkController = new CursorSdkController(options.cursorSdk, () => this.processEnvironment ?? process.env);
    this.commands = { ...options.commands };
    this.dataDirectory = options.dataDirectory;
    this.cancelGraceMs = Math.max(100, Math.min(options.cancelGraceMs ?? DEFAULT_PROVIDER_CANCEL_GRACE_MS, 30_000));
    this.harnessRegistry = harnessRegistry;
    this.metadataCache = options.metadataCache ?? new ProviderMetadataCache();
    this.detectProviderImplementation = options.detectProvider ?? detectProvider;
    this.backendProbeNow = options.backendProbeNow ?? (() => new Date());
    this.installationLeases = options.installationLeases;
    this.installationRecovery = new ProviderInstallationRecovery(this.installationLeases);
    this.installationAuthority = new ProviderManagerInstallationAuthority({
      providerRecoveryPending: options.providerRecoveryPending,
      leases: this.installationLeases,
      metadataCache: this.metadataCache,
      operationId: options.installationOperationId ?? randomUUID,
      configuredBoundary: (providerId) =>
        this.configuredInstallationBoundary(providerId),
      invalidateEvidence: (providerId) =>
        this.invalidateInstallationEvidence(providerId),
      onCleanupUnconfirmed: (providerId) =>
        this.installationRecovery.report(providerId, "probe-cleanup-unconfirmed"),
    });
    this.capabilityAuthority = new ProviderCapabilityAuthority({
      cursorSdkEvidence: () => this.cursorSdkController.currentInstallation()?.evidence,
      metadataCache: this.metadataCache,
      resolvedExecutable: (providerId) =>
        this.resolvedCommands.get(providerId),
      installationFingerprint: (providerId, executable, version) =>
        this.installationAuthority.identity(
          providerId,
          executable,
          providerNativeBackendProfile(providerId),
          version,
        ).fingerprint,
      customProbeCapabilities: (providerId, backendProfile, modelId) => {
        const probe = this.backendProbeResults.get(
          `${backendProfile.id}\0${modelId}`,
        );
        return admittedCustomBackendProbeEvidence(
          probe,
          backendProfile,
          modelId,
          this.backendProbeNow(),
          this.capabilityAuthority.installationFingerprint(providerId),
        );
      },
      evidenceTrusted: (providerId) => this.providerEvidenceTrusted(providerId),
    });
    this.ownedLifetimeAbort = options.lifetimeSignal
      ? undefined
      : new AbortController();
    this.lifetimeSignal = options.lifetimeSignal
      ?? this.ownedLifetimeAbort!.signal;
    this.resolveBackendLaunchOptions = options.resolveBackendLaunchOptions;
    this.conversationProviderGate = options.conversationProviderGate;
    this.commandCatalog = new ProviderCommandCatalog({
      installationAuthority: this.installationAuthority,
      resolvedCommand: (providerId) => this.resolvedCommands.get(providerId),
      claudeExecutable: async (cwd) => {
        this.installationAuthority.assertRecoveryComplete("claude");
        const executable = this.resolvedCommands.get("claude") ?? (await this.detect("claude", { cwd })).executable;
        if (!executable) throw new ProviderRuntimeError("invalid_input", "Claude CLI is not installed.");
        this.assertVersionSupported("claude");
        return executable;
      },
      trackAuxiliary: (operation) => this.trackAuxiliary(operation),
      rememberEnvironment: (environment) => { this.processEnvironment = environment; },
      signal: this.lifetimeSignal,
    });
    this.runCoordinator = new ProviderRunCoordinator({
      cancelGraceMs: this.cancelGraceMs,
      forceStopBudgetMs: options.forceStopBudgetMs,
      harnessRegistry: this.harnessRegistry,
      cursorSdk: options.cursorSdk,
      metadataCache: this.metadataCache,
      resolveBackendLaunchOptions: this.resolveBackendLaunchOptions,
      conversationProviderGate: this.conversationProviderGate,
      commandFor: (providerId) => this.commandFor(providerId),
      commandForRun: (input) => input.harnessId === "cursor-sdk" ? this.cursorSdkController.requireInstallation().node : this.commandFor(input.providerId),
      resolvedCommandFor: (providerId) => this.resolvedCommands.get(providerId),
      rememberResolvedCommand: (providerId, executable) => {
        this.resolvedCommands.set(providerId, executable);
      },
      learnSessionCommands: (identity, commands) => this.commandCatalog.learn(identity, commands),
      processEnvironment: () => this.processEnvironment,
      evidenceUncertain: (providerId) => Boolean(this.installationLeases)
        && !this.providerEvidenceTrusted(providerId),
      installationState: (providerId) =>
        this.providerInstallationState(providerId),
      recoveryPending: (providerId) => this.installationAuthority.recoveryPending(providerId),
      capabilityAvailable: (input, capabilityId, configured, negotiated) =>
        this.installationLeases
          ? this.capabilityAuthority.available(
              input,
              capabilityId,
              configured,
              negotiated ?? [],
            )
          : this.testManagerCapabilityAvailable(input, capabilityId),
      capabilityAdmissible: (input, capabilityId, configured) =>
        this.installationLeases
          ? this.capabilityAuthority.admissible(
              input,
              capabilityId,
              configured,
            )
          : this.testManagerCapabilityAvailable(input, capabilityId),
      acquireInstallationUse: (input, executable) => acquireProviderRunInstallation(input, executable, {
        leases: this.installationLeases, authority: this.installationAuthority,
        recovery: this.installationRecovery, cursorSdk: this.cursorSdkController,
      }),
      onCleanupUnconfirmed: (identity, cleanupReason) => {
        options.onRunCleanupUnconfirmed?.(identity, cleanupReason);
        this.installationRecovery.report(identity.providerId, "run-cleanup-unconfirmed");
      },
      onCleanupConfirmedLate: options.onRunCleanupConfirmedLate,
      onQuarantinedRunSettled: (providerId) =>
        this.installationRecovery.report(providerId, "run-cleanup-unconfirmed"),
    });
    for (const providerId of PROVIDER_IDS) {
      const profile = providerNativeBackendProfile(providerId);
      this.backendProfiles.set(profile.id, profile);
      this.protectedBackendProfileIds.add(profile.id);
    }
    for (const profile of options.backendProfiles ?? []) {
      const parsed = modelBackendProfileSchema.parse(profile);
      this.backendProfiles.set(parsed.id, parsed);
      if (parsed.source === "built-in") this.protectedBackendProfileIds.add(parsed.id);
    }
    for (const compatibility of options.backendCompatibilities ?? []) {
      this.backendCompatibilities.set(
        `${compatibility.harnessId}\0${compatibility.backendProfileId}`,
        compatibility,
      );
    }
    for (const result of options.backendProbeResults ?? []) {
      this.recordBackendProbeResult(result);
    }
  }

  isRunning(conversationId: string): boolean {
    return this.runCoordinator.isRunning(conversationId);
  }

  ownsRun(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): boolean {
    return this.runCoordinator.ownsRun(conversationId, identity);
  }

  activeConversationIds(): string[] {
    return this.runCoordinator.activeConversationIds();
  }

  cursorSdkStatus(signal: AbortSignal): Promise<CursorSdkStatus> { return this.cursorSdkController.status(signal); }

  cursorSdkModels(signal: AbortSignal) { return this.cursorSdkController.discoverModels(signal); }

  hasCursorSdkModel(id: string): boolean { return this.cursorSdkController.hasModel(id); }

  ensureCursorSdkCatalog(): Promise<void> {
    return this.trackAuxiliary(() => this.cursorSdkController.ensureCatalog(
      AbortSignal.any([this.lifetimeSignal, AbortSignal.timeout(35_000)]),
    ));
  }

  loginCursorSdk(onUrl: (url: string) => void, signal: AbortSignal): Promise<{ expiresAt: number }> {
    this.assertProviderConfigurationMutable("cursor");
    return this.cursorSdkController.login(onUrl, signal);
  }

  providerCapabilityContract(
    providerId: ProviderId,
  ) {
    return this.capabilityAuthority.contract(providerId);
  }

  providerInstallationFingerprint(providerId: ProviderId): string | null {
    return this.capabilityAuthority.installationFingerprint(providerId);
  }

  providerMaintenanceCapabilityAvailable(
    providerId: ProviderId,
    executable: string | null,
    updateActionVerified: boolean,
  ): boolean {
    return this.capabilityAuthority.maintenanceAvailable(
      providerId,
      executable,
      updateActionVerified,
    );
  }

  harnessIdFor(input: ProviderRunInput): AgentHarnessId {
    validateProviderRunInput(input);
    return this.harnessRegistry.resolve(input).id;
  }

  admissionProblem(input: ProviderRunInput): string | null {
    return this.runCoordinator.admissionProblem(input);
  }

  providerCapabilityAvailable(
    input: ProviderRunInput,
    capabilityId: ProviderCapabilityId,
    configured: readonly ProviderCapabilityId[] = [],
  ): boolean {
    return this.capabilityAuthority.available(
      input,
      capabilityId,
      configured,
    );
  }

  providerInstallationState(providerId: ProviderId): "current" | "changed" | "unverified" {
    return this.installationLeases
      ? this.capabilityAuthority.installationState(providerId)
      : "current";
  }

  recordBackendProbeResult(resultInput: BackendCompatibilityProbeResult): void {
    recordBackendProbeEvidence(
      this.backendProbeResults,
      this.backendProfiles,
      resultInput,
      this.backendProbeNow(),
    );
  }

  /**
   * Test construction bypasses executable attestation, never custom-route
   * capability evidence. This keeps focused harness tests convenient without
   * creating a tool-authority path that exists only under test.
   */
  private testManagerCapabilityAvailable(
    input: ProviderRunInput,
    capabilityId: ProviderCapabilityId,
  ): boolean {
    if (input.backendProfile.source !== "custom") return true;
    // Preserve the test factory's general executable-attestation bypass, but
    // never bypass the pre-execution custom-route gates under audit.
    if (capabilityId === "host-tool-bridge" || capabilityId === "plans") {
      return false;
    }
    if (
      capabilityId !== "text-streaming"
      && capabilityId !== "provider-native-tools"
      && capabilityId !== "tool-activity"
    ) return true;
    const probe = this.backendProbeResults.get(
      `${input.backendProfile.id}\0${input.modelSelection.modelId}`,
    );
    return admittedCustomBackendCapabilities(
      probe,
      input.backendProfile,
      input.modelSelection.modelId,
      this.backendProbeNow(),
      this.capabilityAuthority.installationFingerprint(input.providerId),
    )
      .includes(capabilityId);
  }

  upsertBackendProfile(
    profileInput: ModelBackendProfile,
    ownerProviderId?: ProviderId,
  ): void {
    const profile = modelBackendProfileSchema.parse(profileInput);
    if (ownerProviderId) {
      this.assertProviderConfigurationMutable(ownerProviderId);
    }
    const current = this.backendProfiles.get(profile.id);
    if (current?.source === "built-in" && profile.source !== "built-in") {
      throw new ProviderRuntimeError(
        "invalid_input",
        `Built-in backend '${current.displayName}' cannot be replaced by a custom profile.`,
      );
    }
    if (
      current
      && (
        current.configurationRevision !== profile.configurationRevision
        || current.endpointIdentity !== profile.endpointIdentity
        || current.protocol !== profile.protocol
      )
    ) {
      this.removeBackendProbeResults(profile.id);
    }
    this.backendProfiles.set(profile.id, profile);
    if (profile.source === "built-in") this.protectedBackendProfileIds.add(profile.id);
  }

  removeBackendProfile(profileId: string, ownerProviderId?: ProviderId): void {
    const current = this.backendProfiles.get(profileId);
    if (!current) return;
    if (ownerProviderId) {
      this.assertProviderConfigurationMutable(ownerProviderId);
    }
    if (this.protectedBackendProfileIds.has(profileId) || current.source === "built-in") {
      throw new ProviderRuntimeError(
        "invalid_input",
        `Built-in backend '${current.displayName}' cannot be removed.`,
      );
    }
    this.backendProfiles.delete(profileId);
    this.removeBackendProbeResults(profileId);
    for (const key of this.backendCompatibilities.keys()) {
      if (key.endsWith(`\0${profileId}`)) this.backendCompatibilities.delete(key);
    }
  }

  removeBackendProbeResults(profileId: string): void {
    for (const key of this.backendProbeResults.keys()) {
      if (key.startsWith(`${profileId}\0`)) this.backendProbeResults.delete(key);
    }
  }

  resolveModelRoute(selectionInput: ModelSelection): ResolvedModelRoute {
    if (selectionInput.harnessId === "cursor-sdk") this.cursorSdkController.requireModel(selectionInput.modelId);
    return resolveModelRoute({
      backendProfiles: this.backendProfiles,
      backendCompatibilities: this.backendCompatibilities,
      backendProbeResults: this.backendProbeResults,
      backendProbeNow: this.backendProbeNow,
      capabilityAuthority: this.capabilityAuthority,
    }, selectionInput);
  }

  providerInstallationIdentityForMaintenance(
    providerId: ProviderId,
    executable: string | null,
    version: string | null,
  ): ProviderInstallationIdentity {
    return this.installationAuthority.identity(
      providerId,
      executable ?? this.commandFor(providerId),
      providerNativeBackendProfile(providerId),
      version,
    );
  }

  invalidateInstallationEvidence(providerId: ProviderId): void {
    if (providerId === "cursor") this.cursorSdkController.invalidate();
    this.capabilityAuthority.invalidate(providerId);
    this.resolvedCommands.delete(providerId);
    this.commandCatalog.forgetFailures(providerId);
    this.metadataCache.correlate(providerId, {
      executable: null,
      version: null,
      authState: "unknown",
    });
  }

  private trackAuxiliary<T>(operation: () => Promise<T>): Promise<T> {
    let tracked!: Promise<T>;
    tracked = operation().finally(() => {
      this.auxiliaryOperations.delete(tracked);
    });
    this.auxiliaryOperations.add(tracked);
    return tracked;
  }

  detect(
    providerId: ProviderId,
    options: ProviderManagerDetectionOptions = {},
  ): Promise<ProviderDetection> {
    return this.trackAuxiliary(async () =>
      await this.detectProviderInfo(providerId, options));
  }

  private async detectProviderInfo(
    providerId: ProviderId,
    options: ProviderManagerDetectionOptions,
  ): Promise<ProviderDetection> {
    const {
      installationVerificationAuthority,
      ...detectionOptions
    } = options;
    if (this.lifetimeSignal.aborted) {
      throw new Error("Provider discovery was cancelled.");
    }
    const blocked = !installationVerificationAuthority && this.installationAuthority.recoveryDetection(providerId);
    if (blocked) return blocked;
    if (detectionOptions.refreshEnvironment) await providerEnvironment(true);
    if (this.lifetimeSignal.aborted) {
      throw new Error("Provider discovery was cancelled.");
    }
    const environment = await providerEnvironment();
    if (this.lifetimeSignal.aborted) {
      throw new Error("Provider discovery was cancelled.");
    }
    this.processEnvironment = environment.env;
    const configured = this.commands[providerId]?.trim() || PROVIDER_INFO[providerId].command;
    const resolvedExecutable = this.resolvedCommands.get(providerId);
    // Persisted metadata can refer to a native CLI version replaced while the
    // app was closed. Only this runtime's resolved command establishes active
    // installation authority; initial discovery must resolve the configured
    // command again before correlating its historical metadata.
    const admissionExecutable = resolvedExecutable ?? configured;
    const pathCommand = canonicalProviderExecutable(configured) === null;
    const backendProfile = providerNativeBackendProfile(providerId);
    if (!installationVerificationAuthority) this.installationRecovery.liftForDetection(providerId);
    const admission = this.installationAuthority.acquire(
      providerId,
      admissionExecutable,
      backendProfile,
      "compatibility-probe",
      this.installationAuthority.operationIdentity(
        "compatibility-probe",
        installationVerificationAuthority,
      ),
      installationVerificationAuthority,
    );
    let detection: ProviderDetection;
    try {
      detection = await this.runDiscovery(providerId, {
        ...detectionOptions,
        ...(this.dataDirectory && detectionOptions.dataDirectory === undefined
          ? { dataDirectory: this.dataDirectory }
          : {}),
        refreshEnvironment: false,
        command: configured,
        signal: this.lifetimeSignal,
      });
    } catch (error) {
      const cleanupUnconfirmed = this.auxiliaryCleanupUnconfirmed.recordFailure(providerId, error);
      if (cleanupUnconfirmed) {
        this.installationAuthority.quarantineUnconfirmedCleanup(
          admission,
          "provider-discovery-cleanup-unconfirmed",
        );
      } else {
        this.installationAuthority.release(admission);
      }
      this.invalidateInstallationEvidence(providerId);
      throw error;
    }
    try {
      const replaced = this.installationAuthority.settleDetection(
        admission,
        detection,
        backendProfile,
        installationVerificationAuthority,
        pathCommand
          && !this.installationRecovery.hasActiveRun(providerId)
          && (!resolvedExecutable || this.installationRecovery.replacementAdmissible(providerId)),
      );
      if (replaced && resolvedExecutable) {
        this.capabilityAuthority.invalidate(providerId);
        this.metadataCache.invalidate(providerId);
      }
    } catch (error) {
      this.invalidateInstallationEvidence(providerId);
      throw error;
    }
    if (this.lifetimeSignal.aborted) {
      throw new Error("Provider discovery was cancelled.");
    }
    this.auxiliaryCleanupUnconfirmed.observe(
      providerId,
      detection.cleanupConfirmed,
      detection.cleanupDiagnostic ?? null,
    );
    this.commandCatalog.forgetFailures(providerId);
    if (detection.executable && detection.cleanupConfirmed) {
      this.resolvedCommands.set(providerId, detection.executable);
    } else {
      this.resolvedCommands.delete(providerId);
    }
    if (detection.updateRequired) this.updateRequirements.set(providerId, detection.statusMessage ?? `${PROVIDER_INFO[providerId].name} needs an update.`);
    else this.updateRequirements.delete(providerId);
    this.metadataCache.correlate(providerId, {
      executable: detection.executable ?? null,
      version: detection.cleanupConfirmed
        ? detection.version ?? null
        : null,
      authState: detection.authState,
      probeLatencyMs: detection.probeLatencyMs,
    });
    this.capabilityAuthority.rememberDetection(detection);
    return detection;
  }

  private async runDiscovery(
    providerId: ProviderId,
    options: Parameters<typeof detectProvider>[1] & {},
  ): Promise<ProviderDetection> {
    // OpenCode's isolation proof keeps its npm cache in Inertia's data
    // directory so a cold plugin install is paid once, not on every launch.
    const dataDirectory = options.dataDirectory ?? this.dataDirectory;
    return providerId === "opencode" && dataDirectory
      ? await this.detectProviderImplementation(providerId, options, {
          probeOpenCodePureIsolation: openCodePureIsolationProbeWithDataDirectory(dataDirectory),
        })
      : await this.detectProviderImplementation(providerId, options);
  }

  validateCommand(
    providerId: ProviderId,
    command: string,
    options: ProviderManagerDetectionOptions = {},
  ): Promise<ProviderDetection> {
    return this.trackAuxiliary(async () =>
      await this.validateProviderCommand(providerId, command, options));
  }

  private async validateProviderCommand(
    providerId: ProviderId,
    command: string,
    options: ProviderManagerDetectionOptions,
  ): Promise<ProviderDetection> {
    const {
      installationVerificationAuthority,
      ...detectionOptions
    } = options;
    if (this.lifetimeSignal.aborted) {
      throw new Error("Provider discovery was cancelled.");
    }
    const backendProfile = providerNativeBackendProfile(providerId);
    const admission = this.installationAuthority.acquire(
      providerId,
      command,
      backendProfile,
      "compatibility-probe",
      this.installationAuthority.operationIdentity(
        "compatibility-probe",
        installationVerificationAuthority,
      ),
      installationVerificationAuthority,
    );
    let detection: ProviderDetection;
    try {
      detection = await this.runDiscovery(providerId, {
        ...detectionOptions,
        command,
        signal: this.lifetimeSignal,
      });
    } catch (error) {
      const cleanupUnconfirmed = this.auxiliaryCleanupUnconfirmed.recordFailure(providerId, error);
      if (cleanupUnconfirmed) {
        this.installationAuthority.quarantine(
          admission,
          "provider-validation-cleanup-unconfirmed",
        );
      } else {
        this.installationAuthority.release(admission);
      }
      throw error;
    }
    this.installationAuthority.settleDetection(
      admission,
      detection,
      backendProfile,
      installationVerificationAuthority,
    );
    if (this.lifetimeSignal.aborted) {
      throw new Error("Provider discovery was cancelled.");
    }
    this.auxiliaryCleanupUnconfirmed.observe(
      providerId,
      detection.cleanupConfirmed,
      detection.cleanupDiagnostic ?? null,
    );
    return detection;
  }

  /**
   * Capability evidence trust is scoped per provider (#336): one provider's
   * unconfirmed cleanup must not disable every other provider, and each doubt
   * clears on that provider's next confirmed-clean operation.
   */
  private providerEvidenceTrusted(providerId: ProviderId): boolean {
    return !this.installationAuthority.uncertainFor(providerId)
      && !this.auxiliaryCleanupUnconfirmed.has(providerId)
      && this.metadataCache.processCleanupConfirmed(providerId);
  }

  observeInstallationEvents(
    listener: (event: ProviderInstallationEvent) => void,
  ): () => void {
    return this.installationRecovery.observe(listener);
  }

  recoverInstallation(providerId: ProviderId): void {
    if (!this.installationRecovery.liftForUser(providerId)) return;
    if (canonicalProviderExecutable(this.configuredInstallationBoundary(providerId)) === null) {
      this.resolvedCommands.delete(providerId);
    }
  }

  setCommand(providerId: ProviderId, command?: string): void {
    this.recoverInstallation(providerId);
    this.assertProviderConfigurationMutable(providerId);
    const value = command?.trim();
    if (value) this.commands[providerId] = value;
    else delete this.commands[providerId];
    this.resolvedCommands.delete(providerId);
    this.commandCatalog.forgetFailures(providerId);
    this.capabilityAuthority.invalidate(providerId);
    this.metadataCache.invalidate(providerId);
  }

  assertProviderConfigurationMutable(providerId: ProviderId): void {
    if (!this.installationLeases?.hasProviderAuthority(providerId)) return;
    throw new ProviderInstallationAdmissionError(
      "Provider configuration cannot change while its installation is owned.",
      [],
    );
  }

  detectAll(options: DetectAllProvidersOptions = {}): Promise<ProviderDetection[]> {
    return this.trackAuxiliary(async () => await detectAllProviders(
      async (id, detectionOptions) => await this.detect(id, detectionOptions),
      this.lifetimeSignal,
      options,
    ));
  }

  authLaunch(
    providerId: ProviderId,
    cwd = process.cwd(),
    method?: ProviderAuthMethod,
  ): Promise<ProviderAuthLaunch> {
    return this.trackAuxiliary(async () => {
      this.installationAuthority.assertRecoveryComplete(providerId);
      let executable = this.resolvedCommands.get(providerId);
      if (!executable) executable = (await this.detect(providerId, { cwd, refreshEnvironment: true })).executable;
      if (!executable) throw new ProviderRuntimeError("invalid_input", `${PROVIDER_INFO[providerId].name.replace(/ CLI$/u, "")} CLI is not installed.`);
      this.assertVersionSupported(providerId);
      const environment = await providerEnvironment();
      this.processEnvironment = environment.env;
      return await prepareProviderAuthLaunch({
        providerId, executable, cwd, environment: environment.env,
        installationVersion: this.metadataCache.nativeScope(providerId).version,
        signal: this.lifetimeSignal, installationAuthority: this.installationAuthority,
        ...(method ? { method } : {}),
      });
    });
  }

  async terminalResumeLaunch(
    conversationId: string,
    providerId: ProviderId,
    sessionId: string,
    cwd: string,
  ): Promise<ProviderTerminalResumeLaunch> {
    this.installationAuthority.assertRecoveryComplete(providerId);
    this.conversationProviderGate?.(conversationId, providerId);
    const detection = await this.detect(providerId, {
      cwd,
      refreshEnvironment: true,
    });
    if (!detection.executable) {
      throw new ProviderRuntimeError(
        "invalid_input",
        `${PROVIDER_INFO[providerId].name.replace(/ CLI$/u, "")} CLI is not installed.`,
      );
    }
    this.assertVersionSupported(providerId);
    if (
      providerId === "cursor"
      && !cursorVersionHasVerifiedAcpTerminalResume(detection.version)
    ) {
      throw new ProviderRuntimeError(
        "invalid_input",
        `This Cursor build is not verified to share ACP and terminal resume IDs. Verified build: ${CURSOR_ACP_TERMINAL_RESUME_VERIFIED_VERSION}.`,
      );
    }
    if (!detection.canRun) {
      throw new ProviderRuntimeError(
        "invalid_input",
        detection.statusMessage
          ? `${PROVIDER_INFO[providerId].name} cannot resume this session: ${detection.statusMessage}.`
          : `${PROVIDER_INFO[providerId].name} is not ready to resume this session.`,
      );
    }
    const environment = await providerEnvironment();
    this.processEnvironment = environment.env;
    const childEnvironment = providerChildEnvironment(
      providerId,
      environment.env,
    );
    try {
      const launch = providerTerminalResumeLaunch(
        detection.executable,
        providerId,
        sessionId,
        childEnvironment,
      );
      const installationUse = this.installationAuthority.acquire(
        providerId,
        detection.executable,
        providerNativeBackendProfile(providerId),
        "provider-server",
        this.installationAuthority.operationIdentity("provider-server"),
      );
      return {
        ...launch,
        installationUse: this.installationAuthority.transfer(installationUse),
      };
    } catch (error) {
      throw new ProviderRuntimeError(
        "invalid_input",
        error instanceof Error
          ? error.message
          : "The saved provider session ID is invalid or stale.",
      );
    }
  }

  cachedMetadata(providerId: ProviderId): ProviderMetadata {
    return this.metadataCache.current(providerId);
  }

  learnAccountRateLimits(providerId: ProviderId, rateLimits: ProviderMetadata["rateLimits"]): void {
    if (rateLimits.length === 0) return;
    this.metadataCache.learn(providerId, this.metadataCache.nativeScope(providerId).executable, { rateLimits }, "provider");
  }

  metadataReadTimedOut(providerId: ProviderId): boolean {
    return this.metadataCache.lastReadTimedOut(providerId);
  }

  metadata(
    providerId: ProviderId,
    cwd = process.cwd(),
    options: ProviderManagerMetadataRequestOptions = {},
  ): Promise<ProviderMetadata> {
    return this.trackAuxiliary(async () =>
      await this.readMetadata(providerId, cwd, options));
  }

  private async readMetadata(
    providerId: ProviderId,
    cwd: string,
    options: ProviderManagerMetadataRequestOptions,
  ): Promise<ProviderMetadata> {
    const {
      installationVerificationAuthority,
      ...metadataOptions
    } = options;
    const signal = this.lifetimeSignal;
    if (signal.aborted) return this.metadataCache.current(providerId);
    if (!installationVerificationAuthority) this.installationAuthority.assertRecoveryComplete(providerId);
    let executable = this.resolvedCommands.get(providerId);
    if (!executable) executable = (await this.detect(providerId, {
      signal,
      cwd,
      ...(installationVerificationAuthority
        ? { installationVerificationAuthority }
        : {}),
    })).executable;
    if (!executable) return this.metadataCache.current(providerId);
    this.assertVersionSupported(providerId);
    const environment = await providerEnvironment();
    if (signal.aborted) return this.metadataCache.current(providerId);
    this.processEnvironment = environment.env;
    const admission = this.installationAuthority.acquire(
      providerId,
      executable,
      providerNativeBackendProfile(providerId),
      "metadata-discovery",
      this.installationAuthority.operationIdentity(
        "metadata-discovery",
        installationVerificationAuthority,
      ),
      installationVerificationAuthority,
    );
    let metadata: ProviderMetadata;
    try {
      metadata = await this.metadataCache.metadata(
        providerId,
        executable,
        providerChildEnvironment(providerId, environment.env),
        cwd,
        { ...metadataOptions, signal },
      );
    } catch (error) {
      this.installationAuthority.quarantineUnconfirmedCleanup(
        admission,
        "provider-metadata-terminal-outcome-unavailable",
      );
      throw error;
    }
    if (!this.metadataCache.processCleanupConfirmed(providerId)) {
      this.installationAuthority.quarantineUnconfirmedCleanup(
        admission,
        "provider-metadata-cleanup-unconfirmed",
      );
      return metadata;
    }
    if (!this.installationAuthority.release(admission)) {
      throw new ProviderRuntimeError(
        "lifecycle_corruption",
        "Provider metadata could not release exact installation authority.",
      );
    }
    return metadata;
  }

  verifyInstallationConformance(
    providerId: ProviderId,
    cwd: string,
    authority: ProviderInstallationVerificationAuthority,
  ): Promise<ProviderInstallationIdentity> {
    return verifyProviderInstallationConformance(this, providerId, cwd, authority);
  }

  claudeUsage(cwd: string): ReturnType<typeof readManagedClaudeUsage> {
    return this.trackAuxiliary(async () => {
      this.assertVersionSupported("claude");
      return await readManagedClaudeUsage(this.resolvedCommands.get("claude"), cwd, this.installationAuthority, this.lifetimeSignal);
    });
  }

  openCodeUsageAccount(cwd: string, model: string | undefined, signal: AbortSignal): ReturnType<typeof readManagedOpenCodeAccount> {
    return this.trackAuxiliary(async () => {
      this.assertVersionSupported("opencode");
      return await readManagedOpenCodeAccount(this.resolvedCommands.get("opencode"), cwd, model, this.installationAuthority, AbortSignal.any([signal, this.lifetimeSignal]));
    });
  }

  /** Account quota from `agy usage --json`, run outside any user workspace. */
  antigravityUsage(signal: AbortSignal): ReturnType<typeof readManagedAntigravityUsage> {
    return this.trackAuxiliary(async () => {
      this.assertVersionSupported("antigravity");
      return await readManagedAntigravityUsage(this.resolvedCommands.get("antigravity"), this.installationAuthority,
        AbortSignal.any([signal, this.lifetimeSignal]));
    });
  }

  private assertVersionSupported(providerId: ProviderId): void {
    const updateRequired = this.updateRequirements.get(providerId);
    if (updateRequired) throw new ProviderRuntimeError("invalid_input", updateRequired);
  }

  codexControlContext(cwd: string): Promise<CodexControlContext> {
    return codexUsageContext(cwd, async () => this.resolvedCommands.get("codex") ?? (await this.detect("codex", { cwd })).executable,
      this.installationAuthority, (env) => { this.processEnvironment = env; });
  }

  nativeConversation(request: NativeConversationRequest, selection: ModelSelection, context: NativeConversationExecutionContext): Promise<NativeConversationResult> {
    return this.trackAuxiliary(async () => {
      const route = this.resolveModelRoute(selection);
      const executable = this.resolvedCommands.get(route.providerId) ?? (await this.detect(route.providerId, { cwd: context.sourceCwd ?? context.cwd, signal: context.signal })).executable;
      if (!executable) throw new ProviderRuntimeError("invalid_input", "The native provider executable is unavailable.");
      return await executeNativeConversation(request, selection, context, { route, executable, registry: this.harnessRegistry,
        installationVersion: this.metadataCache.nativeScope(route.providerId).version,
        resolveRoute: () => this.resolveModelRoute(selection),
        installation: this.installationAuthority, lifetimeSignal: this.lifetimeSignal, isRunning: (id) => this.isRunning(id),
        gate: this.conversationProviderGate, resolveLaunch: this.resolveBackendLaunchOptions });
    });
  }

  async piSkills(cwd: string): Promise<Awaited<ReturnType<typeof discoverPiSkills>>> {
    this.installationAuthority.assertRecoveryComplete("pi");
    const executable = this.resolvedCommands.get("pi") ?? (await this.detect("pi", { cwd })).executable;
    if (!executable) throw new ProviderRuntimeError("invalid_input", "Pi is not installed.");
    return await discoverPiSkills(this.installationAuthority, executable, cwd, (operation) => this.trackAuxiliary(operation),
      this.lifetimeSignal);
  }

  async claudeSkills(
    cwd: string,
    forceReload: boolean,
    context: ProviderInstallationReadContext = {},
  ): Promise<Awaited<ReturnType<typeof discoverClaudeSkills>>> {
    if (!context.installationVerificationAuthority) this.installationAuthority.assertRecoveryComplete("claude");
    let executable = this.resolvedCommands.get("claude");
    if (!executable) executable = (await this.detect("claude", { ...context, cwd })).executable;
    if (!executable) throw new ProviderRuntimeError("invalid_input", "Claude CLI is not installed.");
    this.assertVersionSupported("claude");
    return await discoverClaudeSkills(this.installationAuthority, executable, cwd, forceReload, {
      ...(context.installationVerificationAuthority ? { authority: context.installationVerificationAuthority } : {}),
      rememberEnvironment: (environment) => { this.processEnvironment = environment; },
    });
  }

  providerCommands(scope: ProviderCommandScope): Promise<ProviderSlashCommand[]> {
    return this.commandCatalog.list(scope);
  }

  reportedProviderCommands(scope: ProviderCommandScope): readonly ProviderSlashCommand[] | undefined {
    return this.commandCatalog.reported(scope);
  }

  run(
    input: ProviderRunInput,
    callbacks: ProviderRunCallbacks = {},
  ): Promise<ProviderRunResult> {
    return this.installationRecovery.observeRun(
      input.providerId,
      callbacks,
      (observed) => this.runCoordinator.run(input, observed),
    );
  }

  compact(
    input: ProviderRunInput,
    instruction?: string,
    callbacks: ProviderRunCallbacks = {},
  ): Promise<ProviderCompactionResult> {
    return this.runCoordinator.compact(input, instruction, callbacks);
  }

  cancel(conversationId: string): boolean {
    return this.runCoordinator.cancel(conversationId);
  }

  steer(
    conversationId: string,
    input: ProviderSteerInput,
    identity: { runId: string; turnId: string },
  ): Promise<boolean> {
    return this.runCoordinator.steer(conversationId, input, identity);
  }

  setGoal(
    conversationId: string,
    input: ProviderGoalMutation,
    identity: { runId: string; turnId: string },
  ): Promise<ProviderGoalSnapshot | null> {
    return this.runCoordinator.setGoal(conversationId, input, identity);
  }

  clearGoal(
    conversationId: string,
    identity: { runId: string; turnId: string },
  ): Promise<boolean | "superseded"> {
    return this.runCoordinator.clearGoal(conversationId, identity);
  }

  stopSubagent(conversationId: string, providerTaskId: string | null, identity: { runId: string; turnId: string }, providerToolUseId: string | null = null): Promise<SubagentStopOutcome> {
    return this.runCoordinator.stopSubagent(conversationId, providerTaskId, identity, providerToolUseId);
  }

  backgroundSubagent(conversationId: string, providerToolUseId: string, identity: { runId: string; turnId: string }): Promise<SubagentBackgroundResult> {
    return this.runCoordinator.backgroundSubagent(conversationId, providerToolUseId, identity);
  }

  stopOwned(
    conversationId: string,
    identity: { runId: string; turnId: string },
    graceMs = this.cancelGraceMs,
    hooks?: { escalated?(): void },
  ): Promise<OwnedProviderStopResult> {
    return this.runCoordinator.stopOwned(conversationId, identity, graceMs, hooks);
  }

  beginShutdown(deadlineAt: number): void {
    this.shutdownDeadlineAt ??= deadlineAt;
    this.runCoordinator.beginShutdown(deadlineAt);
  }

  async disposeAll(): Promise<void> {
    this.ownedLifetimeAbort?.abort(
      new Error("The provider manager is shutting down."),
    );
    const probesSettled = await drainBeforeShutdownReserve(
      this.auxiliaryOperations,
      this.shutdownDeadlineAt,
    );
    const cleanupFailure = providerCleanupUnconfirmedError({
      runCleanupConfirmed: await this.runCoordinator.disposeAll(),
      probesSettled,
      installationUncertain: this.installationAuthority.uncertain,
      discovery: this.auxiliaryCleanupUnconfirmed.diagnostics(),
      metadata: this.metadataCache.processCleanupDiagnostics(),
    });
    if (cleanupFailure) throw cleanupFailure;
  }

  respondToApproval(
    conversationId: string,
    requestId: string,
    decision: AgentApprovalDecision,
    identity: { runId: string; turnId: string },
  ): boolean {
    return this.runCoordinator.respondToApproval(
      conversationId,
      requestId,
      decision,
      identity,
    );
  }

  respondToInput(
    conversationId: string,
    requestId: string,
    answers: Record<string, string[]>,
    identity: { runId: string; turnId: string },
  ): boolean {
    return this.runCoordinator.respondToInput(
      conversationId,
      requestId,
      answers,
      identity,
    );
  }

  private commandFor(providerId: ProviderId): string {
    const resolved = this.resolvedCommands.get(providerId);
    if (resolved) return resolved;
    const configured = this.commands[providerId]?.trim();
    if (configured && !configured.includes("\0")) return configured;
    const piExecutable = providerId === "pi" ? this.processEnvironment?.INERTIA_PI_EXECUTABLE?.trim() : undefined;
    if (piExecutable && !/[\u0000\r\n]/u.test(piExecutable)) return piExecutable;
    return PROVIDER_INFO[providerId].command;
  }

  private configuredInstallationBoundary(providerId: ProviderId): string {
    const configured = this.commands[providerId]?.trim();
    return configured && !configured.includes("\0")
      ? configured
      : providerId === "pi" ? this.processEnvironment?.INERTIA_PI_EXECUTABLE?.trim() || PROVIDER_INFO.pi.command
        : PROVIDER_INFO[providerId].command;
  }
}
