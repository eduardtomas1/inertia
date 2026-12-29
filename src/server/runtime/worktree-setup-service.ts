import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, relative } from "node:path";

import { isInsideOrEqual } from "../../node/path-containment";
import type { ClientCommand, Project } from "../../shared/contracts";
import { worktreeSetupFailures, type WorktreeSetupApproval, type WorktreeSetupFailure } from "../../shared/worktree-setup";
import type { RuntimeStore } from "../database";
import { GitError, inspectOwnedWorktreeCleanupState } from "../git";
import { isGitProcessTreeTerminationFailure } from "../git/types";
import type { StoredConversationWorktreeOwnership } from "../persistence/types";
import type { WorktreeSetupTicket } from "../persistence/worktree-setup-repository";
import { RestrictedCliError, runRestrictedCli } from "../restricted-cli-runner";
import { RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../runtime-errors";
import type { WorkspaceRunController } from "./workspace-run-controller";
import { resolveSetupAction, setupDigest } from "./worktree-setup-action";

type Payload<T extends "worktree.setup.preview" | "worktree.setup.configure" | "worktree.setup.resolve"> =
  Extract<ClientCommand, { type: T }>["payload"];
type Receipt = Extract<StoredConversationWorktreeOwnership, { creationState: "created" }>;
type UpdatedSetup = Extract<Payload<"worktree.setup.resolve">, { decision: "update" }>;

export interface SetupOrigin {
  signal?: AbortSignal;
  agentAuthorized?(): boolean;
}

interface SetupDependencies {
  store: RuntimeStore;
  dataDirectory: string;
  workspaceRuns: Pick<WorkspaceRunController<never>, "trackSourceControl">;
  broadcastSnapshot(): void;
  lifetime?: AbortSignal;
}

const CHANGED = "The setup or project changed. Review the current settings and try again.";
const MAX_ACTIVE_SETUPS = 4;

function setupFailureMessage(reason: WorktreeSetupFailure): string {
  return `${worktreeSetupFailures[reason]} Your worktree was kept. Open Project settings to review setup.`;
}

class SetupFailure extends RuntimeRequestError {
  constructor(readonly reason: WorktreeSetupFailure) {
    super(setupFailureMessage(reason), USER_CORRECTABLE_REQUEST);
  }
}

export class WorktreeSetupCleanupError extends SetupFailure {
  constructor() {
    super("cleanup");
  }
}

function refusal(message = CHANGED): RuntimeRequestError {
  return new RuntimeRequestError(message, USER_CORRECTABLE_REQUEST);
}

interface RunningSetup {
  controller: AbortController;
  completion: Promise<void>;
}

export class WorktreeSetupService {
  private readonly running = new Map<string, RunningSetup>();
  private readonly duo = new Map<string, RunningSetup>();
  private readonly stopping = new AbortController();
  private drain?: Promise<PromiseSettledResult<void>[]>;

  constructor(private readonly dependencies: SetupDependencies) {
    const lifetime = dependencies.lifetime;
    if (lifetime?.aborted) void this.beginShutdown();
    else lifetime?.addEventListener("abort", () => { void this.beginShutdown(); }, { once: true });
  }

  private beginShutdown(): Promise<PromiseSettledResult<void>[]> {
    if (!this.drain) {
      const active = [...this.running.values(), ...this.duo.values()];
      this.drain = Promise.allSettled(active.map(({ completion }) => completion));
      this.stopping.abort();
    }
    return this.drain;
  }

  async shutdown(): Promise<void> {
    const results = await this.beginShutdown();
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    const failed = failures.find(({ reason }) => reason instanceof WorktreeSetupCleanupError)
      ?? failures.find(({ reason }) => !(reason instanceof SetupFailure));
    if (failed) throw failed.reason;
  }

  private publish(): void {
    if (this.stopping.signal.aborted) return;
    try {
      this.dependencies.broadcastSnapshot();
    } catch {
      return;
    }
  }

  private project(projectId: string, version: string): Project {
    const project = this.dependencies.store.project(projectId);
    if (project.updatedAt !== version || project.workspaceKind === "scratch") throw refusal();
    this.dependencies.store.projectPath(projectId);
    return project;
  }

  async preview(input: Payload<"worktree.setup.preview">): Promise<WorktreeSetupApproval> {
    const { projectId, expectedUpdatedAt, actionId, includeAgents } = input;
    const project = this.project(projectId, expectedUpdatedAt);
    const { approval } = await resolveSetupAction(project, this.dependencies.dataDirectory, actionId, includeAgents);
    this.project(projectId, expectedUpdatedAt);
    return approval;
  }

  async configure(input: Payload<"worktree.setup.configure">): Promise<void> {
    const { projectId, expectedUpdatedAt, approval } = input;
    const resolved = approval && await this.preview({ projectId, expectedUpdatedAt,
      actionId: approval.actionId, includeAgents: approval.includeAgents });
    if (approval && resolved?.digest !== approval.digest) throw refusal();
    if (!this.dependencies.store.conversationWorktrees.setup.configure(projectId, expectedUpdatedAt, resolved)) {
      throw refusal();
    }
  }

  plan(projectId: string, origin: SetupOrigin): string | null {
    if (this.stopping.signal.aborted) throw refusal("Inertia is closing.");
    if (origin.signal?.aborted) throw refusal("Worktree creation was cancelled.");
    const approval = this.dependencies.store.project(projectId).worktreeSetup;
    if (!approval || (origin.agentAuthorized && (!approval.includeAgents || !origin.agentAuthorized()))) return null;
    return approval.digest;
  }

  interruptPending(projectId: string, conversationId: string, digest: string): void {
    const { conversationWorktrees } = this.dependencies.store;
    const receipt = conversationWorktrees.get(conversationId);
    if (receipt?.creationState === "created") {
      conversationWorktrees.setup.transition({ projectId, conversationId, digest, attempt: 0 },
        receipt.ownershipToken, "pending", "failed", "interrupted");
    }
  }

  async prepare(projectId: string, conversationId: string, digest: string, origin: SetupOrigin): Promise<void> {
    await this.perform({ projectId, conversationId, digest, attempt: 0 }, "pending", origin);
  }

  cancelDuo(launchId: string): void {
    this.duo.get(launchId)?.controller.abort();
  }

  async prepareDuo(
    launchId: string,
    sides: readonly { payload: { projectId: string }; conversationId: string; setupDigest?: string }[],
    cancelled: boolean,
  ): Promise<void> {
    if (this.duo.has(launchId)) throw refusal();
    const controller = new AbortController();
    if (cancelled) controller.abort();
    const completion = Promise.resolve().then(async () => {
      const preparations = await Promise.allSettled(sides.map(async (side) => {
        if (side.setupDigest) {
          await this.prepare(side.payload.projectId, side.conversationId, side.setupDigest, { signal: controller.signal });
        }
      }));
      const failures = preparations.filter((result): result is PromiseRejectedResult => result.status === "rejected");
      const failed = failures.find(({ reason }) => reason instanceof WorktreeSetupCleanupError)
        ?? failures.find(({ reason }) => !controller.signal.aborted
          || !(reason instanceof SetupFailure) || reason.reason === "interrupted");
      if (failed) throw failed.reason;
    }).finally(() => this.duo.delete(launchId));
    this.duo.set(launchId, { controller, completion });
    await completion;
  }

  private async cancelRunning(conversationId: string): Promise<void> {
    const current = this.running.get(conversationId);
    if (!current) throw refusal();
    current.controller.abort();
    try {
      await current.completion;
    } catch (error) {
      if (!(error instanceof SetupFailure && error.reason === "cancelled")) throw error;
    }
  }

  async resolve(input: Payload<"worktree.setup.resolve">): Promise<void> {
    const { projectId, conversationId, digest, attempt, decision } = input;
    const { conversationWorktrees } = this.dependencies.store;
    const status = conversationWorktrees.setup.status(projectId, conversationId);
    if (!status || status.digest !== digest || status.attempt !== attempt) throw refusal();
    if (decision === "cancel") {
      if (status.state !== "running") throw refusal();
      return this.cancelRunning(conversationId);
    }
    if (this.stopping.signal.aborted) throw new SetupFailure("interrupted");
    if (status.state !== "failed" || this.running.has(conversationId)) throw refusal();
    if (status.failure === "cleanup" && !input.acknowledgedCleanup) {
      throw refusal("Check that all setup processes have stopped before continuing.");
    }
    if (decision === "skip") {
      const receipt = conversationWorktrees.get(conversationId);
      if (receipt?.creationState !== "created"
        || !conversationWorktrees.setup.transition(input, receipt.ownershipToken, "failed", "skipped")) throw refusal();
      return;
    }
    const approval = this.dependencies.store.project(projectId).worktreeSetup;
    if (!approval) throw refusal();
    if (decision === "update") {
      if (approval.digest === digest || approval.digest !== input.approvedDigest) throw refusal();
      await this.perform(input, "failed", {}, input);
      return;
    }
    if (decision !== "retry" || approval.digest !== digest) throw refusal();
    await this.perform(input, "failed", {});
  }

  private target(ticket: WorktreeSetupTicket, receipt: Receipt, state: "running" | "failed" = "running"): string {
    const { store, dataDirectory } = this.dependencies;
    const path = store.conversationWorktrees.setup.target(ticket, receipt.ownershipToken, state);
    const expected = join(realpathSync.native(dataDirectory), "worktrees", ticket.conversationId);
    const project = store.project(ticket.projectId);
    if (!project.repositoryRoot || project.workspaceKind === "scratch"
      || receipt.branch !== `inertia/${ticket.conversationId.slice(0, 8)}`
      || relative(expected, realpathSync.native(path)) !== ""
      || relative(expected, realpathSync.native(receipt.path)) !== ""
      || isInsideOrEqual(realpathSync.native(project.repositoryRoot), expected)) throw refusal();
    return expected;
  }

  private async verify(
    ticket: WorktreeSetupTicket, receipt: Receipt, cwd: string, state: "running" | "failed" = "running",
  ): Promise<void> {
    const inspected = await inspectOwnedWorktreeCleanupState(
      this.dependencies.store.projectPath(ticket.projectId), cwd, receipt.branch,
      receipt.branchHead, receipt.worktreeId, receipt.repositoryIdentity, receipt.ownershipToken, receipt.filesystemReceipt,
    );
    if (inspected.state !== "registered" || inspected.identity.branch !== receipt.branch
      || inspected.identity.head !== receipt.branchHead || relative(cwd, realpathSync.native(inspected.identity.path)) !== ""
      || relative(cwd, this.target(ticket, receipt, state)) !== "") throw refusal();
  }

  private async perform(
    initial: WorktreeSetupTicket, from: "pending" | "failed", origin: SetupOrigin, update?: UpdatedSetup,
  ): Promise<void> {
    const { conversationWorktrees } = this.dependencies.store;
    const { conversationId } = initial;
    const receipt = conversationWorktrees.get(conversationId);
    if (receipt?.creationState !== "created" || this.running.has(conversationId)) throw refusal();
    const blocked = this.stopping.signal.aborted ? "interrupted" : origin.signal?.aborted ? "cancelled"
      : this.running.size >= MAX_ACTIVE_SETUPS ? "busy" : null;
    if (blocked) {
      if (from === "pending") {
        if (!conversationWorktrees.setup.transition(initial, receipt.ownershipToken, from, "failed", blocked)) throw refusal();
        this.publish();
      }
      throw new SetupFailure(blocked);
    }
    if (!update && !conversationWorktrees.setup.transition(initial, receipt.ownershipToken, from, "running")) throw refusal();
    const ticket = update ? initial : { ...initial, attempt: initial.attempt + 1 };
    const controller = new AbortController();
    const completion = Promise.resolve().then(() => this.execute(ticket, receipt, origin, controller, update)).finally(() => {
      this.running.delete(conversationId);
      this.publish();
    });
    this.running.set(conversationId, { controller, completion });
    await completion;
  }

  private async execute(
    initial: WorktreeSetupTicket,
    receipt: Receipt,
    origin: SetupOrigin,
    controller: AbortController,
    update?: UpdatedSetup,
  ): Promise<void> {
    const { store, dataDirectory, workspaceRuns } = this.dependencies;
    const { conversationId, projectId } = initial;
    const digest = update?.approvedDigest ?? initial.digest;
    let ticket = initial;
    let claimed = !update;
    const setup = store.conversationWorktrees.setup;
    const signal = AbortSignal.any([controller.signal, this.stopping.signal, ...origin.signal ? [origin.signal] : []]);
    let failure: WorktreeSetupFailure = "identity";
    const classify = (error: unknown): WorktreeSetupFailure => {
      if (error instanceof WorktreeSetupCleanupError || isGitProcessTreeTerminationFailure(error)
        || (error instanceof RestrictedCliError && error.code === "cleanup")) return "cleanup";
      if (this.stopping.signal.aborted) return "interrupted";
      if (signal.aborted) return "cancelled";
      return error instanceof RestrictedCliError ? error.code : failure;
    };
    try {
      signal.throwIfAborted();
      const state = update ? "failed" : "running";
      const cwd = this.target(ticket, receipt, state);
      failure = "busy";
      await workspaceRuns.trackSourceControl(
        "Set up worktree", projectId, conversationId, cwd, `worktree-setup:${randomUUID()}`,
        async () => {
          try {
            failure = "changed";
            const project = store.project(projectId);
            const approval = project.worktreeSetup;
            if (approval?.digest !== digest || signal.aborted) throw refusal();
            const invocation = await resolveSetupAction(project, dataDirectory, approval.actionId, approval.includeAgents);
            signal.throwIfAborted();
            if (invocation.approval.digest !== digest || invocation.approval.executable !== approval.executable) throw refusal();
            failure = "identity";
            await this.verify(ticket, receipt, cwd, state);
            signal.throwIfAborted();
            failure = "changed";
            const live = store.project(projectId);
            const action = live.preferences?.actions.find(({ id }) => id === approval.actionId);
            if (live.worktreeSetup?.digest !== digest || !action
              || live.worktreeSetup.executable !== approval.executable || live.worktreeSetup.actionId !== approval.actionId
              || live.worktreeSetup.includeAgents !== approval.includeAgents
              || setupDigest(live, action, approval.executable, approval.includeAgents) !== digest) throw refusal();
            if (origin.agentAuthorized) {
              const child = store.conversation(conversationId);
              if (!approval.includeAgents || !origin.agentAuthorized() || child.archivedAt !== null
                || child.accessMode !== "full" || child.interactionMode !== "build") throw refusal();
            }
            signal.throwIfAborted();
            if (update) {
              if (!setup.startUpdated(initial, receipt, approval, live.updatedAt, update.acknowledgedCleanup === true)) {
                throw refusal();
              }
              ticket = { projectId, conversationId, digest, attempt: initial.attempt + 1 };
              claimed = true;
            }
            failure = "failed";
            const execution = runRestrictedCli(approval.executable, action.args, {
              cwd, signal, environment: invocation.environment, timeoutMs: 300_000,
              maxOutputBytes: 1024 * 1024, failureMessage: "Worktree setup failed.",
            });
            if (update) this.publish();
            await execution;
            signal.throwIfAborted();
            failure = "identity";
            await this.verify(ticket, receipt, cwd);
            signal.throwIfAborted();
          } catch (error) {
            failure = classify(error);
            if (failure === "cleanup") throw new WorktreeSetupCleanupError();
            if (failure === "cancelled") {
              controller.abort();
              throw new GitError("timeout", setupFailureMessage(failure));
            }
            throw new SetupFailure(failure);
          }
        },
        { exclusiveCheckout: true, cancellation: { signal: controller.signal, abort: () => this.cancelRunning(conversationId) } },
      );
      signal.throwIfAborted();
      if (!setup.transition(ticket, receipt.ownershipToken, "running", "succeeded")) throw refusal();
    } catch (error) {
      failure = classify(error);
      if (!claimed && failure !== "cleanup") throw new SetupFailure(failure);
      const changed = setup.transition(ticket, receipt.ownershipToken, claimed ? "running" : "failed", "failed", failure);
      if (failure === "cleanup") throw new WorktreeSetupCleanupError();
      if (!changed) throw refusal();
      throw new SetupFailure(failure);
    }
  }
}
