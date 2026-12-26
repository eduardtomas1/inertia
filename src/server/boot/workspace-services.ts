import { ProviderMetadataCache } from "../provider/metadata";
import { ProviderInstallationLeaseCoordinator } from "../provider/installation-lease";
import { ProviderTerminalResumeRegistry } from "../provider/terminal-resume";
import { TerminalManager } from "../terminal";
import { checkpointCaptureExecutor } from "../runtime/checkpoint-capture-executor";
import { ProjectIdentityRefresher, projectIdentityIsUsable } from "../project-identity-refresh";
import { TurnGitArtifactManager } from "../turn-git-artifacts";
import { BackendProfileController } from "../runtime/backends/backend-profile-controller";
import { ConversationCompactionStates } from "../runtime/conversation-compaction-states";
import { unavailableSecureFileBroker } from "../secure-files";
import { SecureFileAuthorityRegistry } from "../runtime/secure-file-authorities";
import { PrivateConnectTranscriptCache } from "../private-connect/transcript-cache";
import type { RuntimeOptions } from "../runtime-types";
import type { RuntimeBootState, RuntimePersistence } from "./boot-state";
import type { StartupStage } from "./startup";
import type { AdmissionStage } from "./admission";
import type { StorageStage } from "./store";

export function createWorkspaceServices(
  options: RuntimeOptions,
  boot: RuntimeBootState,
  stages: { startup: StartupStage; admission: AdmissionStage; storage: StorageStage; persistence: RuntimePersistence },
) {
  const { dataDirectory } = stages.startup;
  const { runtimeLifetimeAbort, databaseWrites, commandIncidents } = stages.admission;
  const { store } = stages.storage;
  const { recovery, orchestrationEffects } = stages.persistence;
  const recoveryImportFault = process.env.NODE_ENV === "test"
    ? options.recoveryImportFault
    : undefined;
  const testOnlyOnTurnSettled = process.env.NODE_ENV === "test"
    ? options.testOnlyOnTurnSettled
    : undefined;
  const testOnlyProjectIdentityRefresh = process.env.NODE_ENV === "test"
    ? options.testOnlyProjectIdentityRefresh
    : undefined;
  boot.testOnlyProjectIdentityRefresh = testOnlyProjectIdentityRefresh;
  const testOnlyBeforeRuntimeCommand = process.env.NODE_ENV === "test"
    ? options.testOnlyBeforeRuntimeCommand
    : undefined;
  const testOnlyProviderRefresh = process.env.NODE_ENV === "test"
    ? options.testOnlyProviderRefresh
    : undefined;
  const secureFiles = options.secureFiles ?? unavailableSecureFileBroker;
  const secureFileAuthorities = new SecureFileAuthorityRegistry(secureFiles);
  if (options.attachments && recovery.recoveredAttachmentIds.length > 0) {
    void Promise.allSettled(recovery.recoveredAttachmentIds.map(
      (attachmentId) => options.attachments!.cleanup(attachmentId),
    ));
  }
  const projectIdentities = new ProjectIdentityRefresher({
    apply: (projectId, identity) => {
      void databaseWrites.run(async () => {
        try {
          store.updateProject(projectId, identity);
        } catch {
          return;
        }
      }).catch(() => undefined);
    },
  });
  boot.projectIdentities = projectIdentities;
  const projectIdentityCandidates = store.projects()
    .filter(({ workspaceKind }) => workspaceKind !== "scratch")
    .map(({ id, path }) => ({ id, path }));
  boot.projectIdentityCandidates = projectIdentityCandidates;
  const projectIdentityAuthority = {
    revalidate: async (projectId: string, projectPath: string) => {
      if (store.project(projectId).workspaceKind === "scratch") return true;
      if (projectIdentityIsUsable(projectIdentities.state(projectId))) {
        return true;
      }
      return projectIdentityIsUsable(
        await projectIdentities.refresh({ id: projectId, path: projectPath }),
      );
    },
  };
  const privateConnectTranscriptCache = new PrivateConnectTranscriptCache();
  const providerTerminalResumes = new ProviderTerminalResumeRegistry(store.conversationWork);
  const turnGitArtifacts = new TurnGitArtifactManager(store, dataDirectory, undefined, {
    reportIncident: commandIncidents.report,
    databaseWrites,
    isConversationProtected: (conversationId) =>
      Boolean(boot.turns?.activeConversationIds().includes(conversationId))
      || providerTerminalResumes.isActive(conversationId),
  });
  boot.turnGitArtifacts = turnGitArtifacts;
  const registerCheckpointCaptures = checkpointCaptureExecutor({
    effects: orchestrationEffects, store, artifacts: turnGitArtifacts,
    invalidate: (conversationId) => boot.broadcast({ type: "conversation.detail.invalidated", conversationId }),
    retryDelegatedBookkeeping: () => { void boot.delegation?.recover(); },
  });
  boot.registerCheckpointCaptures = registerCheckpointCaptures;
  const providerInstallationLeases = new ProviderInstallationLeaseCoordinator();
  const terminals = new TerminalManager({
    windowsTerminalAuthority: options.windowsTerminalAuthority,
    onOwnedProcessCleanupUnconfirmed:
      options.onOwnedProcessCleanupUnconfirmed,
  });
  boot.terminals = terminals;
  const compactions = new ConversationCompactionStates();
  const metadataCache = new ProviderMetadataCache({
    persistence: {
      load: () => store.loadProviderMetadata(),
      save: (metadata) => store.saveProviderMetadata(metadata),
    },
  });
  const savedSettings = store.settings();
  const backendProfileController = BackendProfileController.open({
    store,
    credentials: options.backendCredentials,
    builtInClaudeProfiles: options.kimiClaudeProfiles ?? [],
    signal: runtimeLifetimeAbort.signal,
  });
  return {
    recoveryImportFault, testOnlyOnTurnSettled, testOnlyBeforeRuntimeCommand, testOnlyProviderRefresh,
    secureFiles, secureFileAuthorities, projectIdentities, projectIdentityAuthority,
    privateConnectTranscriptCache, providerTerminalResumes, turnGitArtifacts, providerInstallationLeases,
    terminals, compactions, metadataCache, savedSettings, backendProfileController,
  };
}

export type ServicesStage = ReturnType<typeof createWorkspaceServices>;
