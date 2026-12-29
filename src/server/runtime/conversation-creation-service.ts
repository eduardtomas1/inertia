import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Conversation, ClientCommand, ProviderInfo } from "../../shared/contracts";
import { effectiveDefaultProviderId } from "../../shared/default-provider";
import {
  providerNativeModelSelection,
  type ModelSelection,
} from "../../shared/model-routing";
import type { RuntimeStore } from "../database";
import {
  createWorktreeWithOwnershipReceipt,
  getRepositoryStatus,
  GitError,
} from "../git";
import { runGitInspection } from "../git/runner";
import type { NewConversationOptions } from "../persistence/types";
import type { ProviderManager } from "../providers";
import { normalizeIdentityPath } from "../project-identity";
import { RuntimeRequestError } from "../runtime-errors";
import type { BackendProfileController } from "./backends/backend-profile-controller";
import type { WorkspaceRunController } from "./workspace-run-controller";
import { ScratchWorkspace } from "./scratch-workspace";
import { WorktreeSetupService, type SetupOrigin } from "./worktree-setup-service";
import {
  pinWorktreeSourceIdentity,
  verifyWorktreeSourceIdentity,
} from "./worktree-source-identity";

export type ConversationCreatePayload = Extract<
  ClientCommand,
  { type: "conversation.create" }
>["payload"];

export interface InternalConversationCreateOptions {
  lineage?: NewConversationOptions["lineage"];
  worktreeFrom?: { checkoutPath: string };
  setupOrigin?: SetupOrigin | "scheduled";
  returnOnSetupFailure?: boolean;
}

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40,64}$/u;

async function resolveWorktreeSourceCommit(
  repositoryPath: string,
  checkoutPath: string,
): Promise<{ sha: string; branch: string | null }> {
  let sha: string;
  try {
    const resolved = await runGitInspection(
      checkoutPath,
      ["rev-parse", "--verify", "HEAD^{commit}"],
      {
        timeoutMs: 5_000,
        maxOutputBytes: 256,
        failureMessage: "Unable to resolve the parent checkout commit.",
      },
    );
    sha = resolved.stdout.toString("utf8").trim();
  } catch (error) {
    if (error instanceof GitError && error.code === "not-repository") {
      throw new RuntimeRequestError("An isolated worktree requires a Git repository.");
    }
    throw new RuntimeRequestError(
      "An isolated worktree requires at least one commit in the parent checkout.",
    );
  }
  if (!COMMIT_SHA_PATTERN.test(sha)) {
    throw new RuntimeRequestError(
      "Git returned an invalid starting commit for the isolated worktree.",
    );
  }
  let branch: string | null = null;
  try {
    const symbolic = await runGitInspection(
      checkoutPath,
      ["symbolic-ref", "-q", "--short", "HEAD"],
      {
        timeoutMs: 5_000,
        maxOutputBytes: 512,
        failureMessage: "Unable to inspect the parent checkout branch.",
      },
    );
    branch = symbolic.stdout.toString("utf8").trim() || null;
  } catch {
    branch = null;
  }
  try {
    await runGitInspection(
      repositoryPath,
      ["cat-file", "-e", `${sha}^{commit}`],
      {
        timeoutMs: 5_000,
        maxOutputBytes: 256,
        failureMessage: "Unable to verify the parent commit in the project repository.",
      },
    );
  } catch {
    throw new RuntimeRequestError(
      "The parent checkout's commit is not available in this project's Git repository.",
    );
  }
  return { sha, branch };
}

export interface ConversationCreationDependencies {
  store: RuntimeStore;
  providers: ProviderManager;
  backendProfileController: BackendProfileController;
  workspaceRuns: Pick<
    WorkspaceRunController<never>,
    "trackSourceControl"
  >;
  dataDirectory: string;
  lifetime?: AbortSignal;
  onWorktreeReady?(conversationId: string): void;
  providerInfo?(): readonly ProviderInfo[];
  broadcastSnapshot(): void;
  testHooks?: {
    afterIsolatedWorktreeCreate?: () => void | Promise<void>;
  };
}

/**
 * One privileged creation path shared by renderer commands and host-owned
 * agent tools. Callers control activation and provenance; this service owns
 * route validation, checkout identity, and compensating persistence.
 */
export class ConversationCreationService {
  readonly setup: WorktreeSetupService;

  constructor(private readonly dependencies: ConversationCreationDependencies) {
    this.setup = new WorktreeSetupService(dependencies);
  }

  ensureScratchProject() {
    return new ScratchWorkspace(this.dependencies.store, this.dependencies.dataDirectory).ensureProject();
  }

  canonicalSelection(payload: ConversationCreatePayload): {
    providerId: Conversation["providerId"];
    selection: ModelSelection;
  } {
    const settings = this.dependencies.store.settings();
    const defaultProviderId = payload.providerId ?? effectiveDefaultProviderId(
      settings.defaultProvider,
      payload.modelSelection ? [] : this.dependencies.providerInfo?.() ?? [],
    );
    const inherited = payload.providerId !== undefined || defaultProviderId === settings.defaultProvider;
    const defaultModel = inherited ? settings.defaultModel : "";
    const requestedModel = inherited ? payload.model : undefined;
    const requestedSelection = payload.modelSelection
      ?? providerNativeModelSelection({
        providerId: defaultProviderId,
        modelId: requestedModel
          || defaultModel
          || "provider-default",
        alias: requestedModel || defaultModel || null,
        reasoningEffort: (inherited ? payload.reasoningEffort || settings.defaultReasoningEffort : "")
          || null,
      });
    const selection = this.dependencies.backendProfileController
      .validateSelection(requestedSelection, {
        allowUnavailableNativeCatalog: true,
      });
    const providerId = this.dependencies.providers
      .resolveModelRoute(selection).providerId;
    if (payload.providerId !== undefined && payload.providerId !== providerId) {
      throw new RuntimeRequestError(
        "The selected provider does not match the verified model route.",
      );
    }
    return { providerId, selection };
  }

  private insert(
    projectId: string,
    title: string,
    options: NewConversationOptions,
    inserted?: (conversation: Conversation) => void,
  ): Conversation {
    const conversation = this.dependencies.store.createConversation(projectId, title, options);
    try {
      inserted?.(conversation);
    } catch (error) {
      this.dependencies.store.deleteConversation(conversation.id);
      throw error;
    }
    return conversation;
  }

  async create(
    payload: ConversationCreatePayload,
    requestId: string,
    inserted?: (conversation: Conversation) => void,
    internal?: InternalConversationCreateOptions,
  ): Promise<Conversation> {
    const lineageOption = internal?.lineage ? { lineage: internal.lineage } : {};
    if (payload.accessMode === undefined) {
      const accessMode = this.dependencies.store.project(payload.projectId).preferences?.defaultAccessMode;
      if (accessMode) payload = { ...payload, accessMode };
    }
    if (this.dependencies.store.project(payload.projectId).workspaceKind === "scratch") {
      if (internal?.worktreeFrom) {
        throw new RuntimeRequestError(
          "An isolated worktree requires a Git project; chats without a project already get their own folder.",
        );
      }
      if (payload.branch || payload.worktreePath) {
        throw new RuntimeRequestError("A chat without a project gets its own folder; it cannot reuse a branch or worktree.");
      }
      const { providerId, selection } = this.canonicalSelection(payload);
      return new ScratchWorkspace(this.dependencies.store, this.dependencies.dataDirectory).createConversation(
        payload.projectId, payload.title,
        { ...payload, id: payload.draftConversationId, providerId, modelSelection: selection, ...lineageOption },
        inserted,
      );
    }
    if (payload.useWorktree === undefined && !payload.worktreePath && !payload.branch && !internal?.worktreeFrom) {
      const preference = this.dependencies.store.project(payload.projectId).preferences?.workspace;
      if (preference !== undefined && preference !== null) {
        payload = { ...payload, useWorktree: preference === "worktree" };
      }
    }
    const useWorktree = Boolean(payload.useWorktree || internal?.worktreeFrom);
    const origin = internal?.setupOrigin ?? (internal?.lineage || internal?.worktreeFrom ? "scheduled" : {});
    const setupDigest = useWorktree && origin !== "scheduled" ? this.setup.plan(payload.projectId, origin) : null;
    const { providerId, selection } = this.canonicalSelection(payload);
    const repositoryPath = this.dependencies.store.projectPath(payload.projectId);
    if (useWorktree && payload.worktreePath) {
      throw new RuntimeRequestError(
        "Choose either an existing worktree or a new isolated worktree.",
      );
    }

    if (payload.worktreePath) {
      const requestedPath = resolve(payload.worktreePath);
      const reusableContext = this.dependencies.store.projectConversations(payload.projectId)
        .find((candidate) => (
          candidate.worktreePath !== null
          && normalizeIdentityPath(resolve(candidate.worktreePath))
            === normalizeIdentityPath(requestedPath)
        ));
      const reusablePath = reusableContext
        ? this.dependencies.store.conversationPath(reusableContext.id)
        : null;
      if (
        reusablePath === null
        || normalizeIdentityPath(reusablePath)
          !== normalizeIdentityPath(requestedPath)
        || normalizeIdentityPath(requestedPath)
          === normalizeIdentityPath(resolve(repositoryPath))
      ) {
        throw new RuntimeRequestError(
          "That worktree is not attached to a chat in this project.",
        );
      }
      const status = await getRepositoryStatus(reusablePath);
      if (payload.branch && payload.branch !== status.branch) {
        throw new RuntimeRequestError(
          `That worktree is currently on ${status.branch ?? "a detached checkout"}, not ${payload.branch}.`,
        );
      }
      return this.insert(
        payload.projectId,
        payload.title,
        {
          ...payload,
          id: payload.draftConversationId,
          providerId,
          modelSelection: selection,
          branch: status.branch,
          worktreePath: status.root,
          ...lineageOption,
        },
        inserted,
      );
    }

    let worktreeSource: Awaited<ReturnType<typeof pinWorktreeSourceIdentity>> | null = null;
    if (useWorktree) {
      try {
        worktreeSource = await pinWorktreeSourceIdentity(repositoryPath);
      } catch (error) {
        if (internal?.worktreeFrom && error instanceof GitError && error.code === "not-repository") {
          throw new RuntimeRequestError("An isolated worktree requires a Git repository.");
        }
        throw error;
      }
    }
    const sourceCommit = internal?.worktreeFrom
      ? await resolveWorktreeSourceCommit(
          worktreeSource?.root ?? repositoryPath,
          internal.worktreeFrom.checkoutPath,
        )
      : null;
    let projectStatus: Awaited<ReturnType<typeof getRepositoryStatus>> | null = null;
    if (!sourceCommit) {
      try {
        projectStatus = await getRepositoryStatus(
          worktreeSource?.root ?? repositoryPath,
        );
      } catch (error) {
        if (!(error instanceof GitError && error.code === "not-repository")) {
          throw error;
        }
      }
      if (payload.branch && payload.branch !== projectStatus?.branch) {
        throw new RuntimeRequestError(
          `The project checkout is currently on ${projectStatus?.branch ?? "a detached checkout"}, not ${payload.branch}.`,
        );
      }
    }

    const conversation = this.insert(
      payload.projectId,
      payload.title,
      {
        ...payload,
        id: payload.draftConversationId,
        providerId,
        modelSelection: selection,
        branch: sourceCommit ? sourceCommit.branch : (projectStatus?.branch ?? null),
        worktreePath: null,
        ...lineageOption,
      },
      inserted,
    );
    if (!useWorktree) return conversation;

    const finishPreflight = this.dependencies.store.conversationWorktrees.guardPreflight(conversation.id);
    try {
      if (!worktreeSource) {
        throw new RuntimeRequestError(
          "The project repository identity is unavailable.",
        );
      }
      const startPoint = sourceCommit?.sha ?? projectStatus?.branch ?? null;
      if (!startPoint) {
        throw new RuntimeRequestError(
          "Check out a branch before creating an isolated worktree.",
        );
      }
      const branch = `inertia/${conversation.id.slice(0, 8)}`;
      const target = join(
        this.dependencies.dataDirectory,
        "worktrees",
        conversation.id,
      );
      mkdirSync(resolve(target, ".."), {
        recursive: true,
        mode: 0o700,
      });
      const createdStatus = await this.dependencies.workspaceRuns
        .trackSourceControl(
          "Create worktree",
          payload.projectId,
          conversation.id,
          worktreeSource.root,
          requestId,
          async () => {
            const verifiedRoot = await verifyWorktreeSourceIdentity(
              repositoryPath,
              worktreeSource,
            );
            const created = await createWorktreeWithOwnershipReceipt(
              verifiedRoot,
              target,
              {
                branch,
                createBranch: true,
                startPoint,
              },
              {
                beforeAdd: (ownershipToken) => {
                  this.dependencies.store.conversationWorktrees.beginCreation(
                    conversation.id,
                    target,
                    branch,
                    ownershipToken,
                    setupDigest,
                  );
                },
                notAdded: () => {
                  this.dependencies.store.conversationWorktrees.rejectCreation(
                    conversation.id,
                  );
                },
                added: (identity) => {
                  this.dependencies.store.conversationWorktrees.recordCreation(
                    conversation.id,
                    target,
                    branch,
                    identity,
                  );
                  finishPreflight();
                },
              },
            );
            this.dependencies.store.updateConversation(conversation.id, {
              worktreePath: created.root,
              branch: created.branch ?? branch,
            });
            await this.dependencies.testHooks?.afterIsolatedWorktreeCreate?.();
            await verifyWorktreeSourceIdentity(repositoryPath, worktreeSource);
            return created;
          },
          {
            recoverReviewedCommit: true,
            serializationRoot: worktreeSource.root,
            verifyRepositoryIdentity: async () => {
              await verifyWorktreeSourceIdentity(repositoryPath, worktreeSource);
            },
          },
        );
      const completed = this.dependencies.store.updateConversation(conversation.id, {
        worktreePath: createdStatus.root,
        branch: createdStatus.branch ?? branch,
      });
      if (setupDigest && origin !== "scheduled") {
        try {
          await this.setup.prepare(payload.projectId, completed.id, setupDigest, origin);
        } catch (error) {
          const worktreeSetup = this.dependencies.store.conversationWorktrees.setup.status(payload.projectId, completed.id);
          if (!internal?.returnOnSetupFailure || worktreeSetup?.state !== "failed") throw error;
          return { ...completed, worktreeSetup };
        }
      }
      this.dependencies.onWorktreeReady?.(completed.id);
      return completed;
    } catch (error) {
      const ownership = this.dependencies.store.conversationWorktrees
        .get(conversation.id);
      if (!ownership?.ownsWorktree) {
        this.dependencies.store.deleteConversation(conversation.id);
      } else if (setupDigest) {
        this.setup.interruptPending(payload.projectId, conversation.id, setupDigest);
      }
      this.dependencies.broadcastSnapshot();
      throw error;
    } finally {
      finishPreflight();
    }
  }
}
