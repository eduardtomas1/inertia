import type { ClientCommand, Conversation, DuoLaunchStatus, ModelSelection } from "../../../shared/contracts";
import type { RuntimeStore } from "../../database";
import { getRepositoryStatus, GitError } from "../../git";
import { sameFilesystemPath } from "../../git/paths";
import { isGitProcessTreeTerminationFailure } from "../../git/types";
import type { CreatedDuoConversations } from "../../persistence/duo-conversation-creation";
import { RecordNotFoundError } from "../../persistence/errors";
import { pairedSetupReady } from "../../persistence/paired-launch-repository";
import { queuedRouteIdentity } from "../../persistence/queued-message-repository";
import { RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../../runtime-errors";
import { WorkspacePathAuthorityError } from "../../workspace-path-authority";
import { hostToolDigest } from "../host-tool-digest";
import type { DuoWorktreeOperations } from "./duo-worktree-recovery";

type Launch = ReturnType<RuntimeStore["pairedLaunch"]>;
type Payload = Extract<ClientCommand, { type: "duo.prepare" }>["payload"];

export interface PreparedDuoLaunch {
  launchId: string;
  state: "prepared";
  sides: [
    { ordinal: 0; conversationId: string; turnId: string },
    { ordinal: 1; conversationId: string; turnId: string },
  ];
  comparison?: { conversationId: string };
}

export async function preparedDuoLaunch(launch: Launch): Promise<PreparedDuoLaunch> {
  const [left, right] = launch.sides;
  if (launch.state !== "prepared" || !left.conversationId || !left.turnId || !right.conversationId || !right.turnId) {
    throw new RuntimeRequestError(launch.error ?? `The Duo launch is ${launch.state}. Inspect its status before continuing.`);
  }
  return {
    launchId: launch.launchId, state: "prepared",
    sides: [
      { ordinal: 0, conversationId: left.conversationId, turnId: left.turnId },
      { ordinal: 1, conversationId: right.conversationId, turnId: right.turnId },
    ],
    ...(launch.comparison?.conversationId ? { comparison: { conversationId: launch.comparison.conversationId } } : {}),
  };
}

export interface DuoSetupReceipt {
  request: string;
  team: string;
}

export class DuoSetupMismatchError extends RuntimeRequestError {
  constructor() {
    super("The Duo chats, model route or worktrees changed. Review the saved chats before starting again.",
      USER_CORRECTABLE_REQUEST);
  }
}

export function verifyDuoSelection(expected: ModelSelection, select: () => ModelSelection): ModelSelection {
  let actual: ModelSelection;
  try {
    actual = select();
  } catch {
    throw new DuoSetupMismatchError();
  }
  if (hostToolDigest(actual) !== hostToolDigest(expected)) throw new DuoSetupMismatchError();
  return actual;
}

function isMismatch(error: unknown): boolean {
  return error instanceof DuoSetupMismatchError || error instanceof WorkspacePathAuthorityError
    || error instanceof RecordNotFoundError || (error instanceof GitError
      && ["invalid-input", "conflict", "not-repository", "not-found"].includes(error.code));
}

function participants(conversations: CreatedDuoConversations): Conversation[] {
  return conversations.comparison ? [...conversations.sides, conversations.comparison] : conversations.sides;
}

function adopted(store: RuntimeStore, launch: Launch): CreatedDuoConversations {
  const [left, right] = launch.sides;
  if (!left.conversationId || !right.conversationId || (launch.comparison && !launch.comparison.conversationId)) {
    throw new DuoSetupMismatchError();
  }
  return {
    sides: [store.conversation(left.conversationId), store.conversation(right.conversationId)],
    comparison: launch.comparison?.conversationId ? store.conversation(launch.comparison.conversationId) : null,
  };
}

export function duoTeamDigest(store: RuntimeStore, launch: Launch, conversations: CreatedDuoConversations): string {
  return hostToolDigest([
    launch.createdAt,
    launch.plans.map((plan) => ({ ...plan, setupDigest: plan.setupDigest !== null, setupState: null })),
    participants(conversations).map((chat) => {
      const project = store.project(chat.projectId);
      return [
        chat.id, chat.createdAt, chat.title, chat.branch, chat.parentConversationId, chat.relationshipToParent,
        queuedRouteIdentity(chat), project.normalizedPath, project.repositoryRoot, project.repositoryIdentity,
        store.conversationWorktrees.get(chat.id),
      ];
    }),
  ]);
}

export function duoSetupState(
  store: RuntimeStore,
  launch: Launch,
  receipt: DuoSetupReceipt,
  fresh = false,
): DuoLaunchStatus["setupRecovery"] {
  if (launch.state !== (fresh ? "preparing" : "failed") || launch.cancelRequested
    || launch.sides.some((side) => side.turnId || side.dispatchState !== "pending")
    || (launch.comparison && (launch.comparison.turnId || launch.comparison.attempt !== 0
      || launch.comparison.state !== (fresh ? "waiting" : "cancelled")))) return undefined;
  try {
    const conversations = adopted(store, launch);
    if (duoTeamDigest(store, launch, conversations) !== receipt.team
      || participants(conversations).some((chat) => chat.archivedAt !== null || chat.settledAt !== null
        || chat.status !== "idle" || chat.providerSessionId || store.hasConversationMessages(chat.id)
        || store.hasConversationTurns(chat.id) || store.queuedMessages.list(chat.id).length > 0)) return undefined;
  } catch (error) {
    if (isMismatch(error)) return undefined;
    throw error;
  }
  return pairedSetupReady(launch) ? "ready" : "waiting";
}

async function verifyCheckout(
  store: RuntimeStore,
  worktrees: DuoWorktreeOperations,
  plan: Launch["plans"][number],
  chat: Conversation,
): Promise<void> {
  const cwd = store.conversationPath(chat.id);
  if (!plan.ownsWorktree) {
    if (chat.branch || chat.worktreePath || store.project(chat.projectId).repositoryRoot) {
      const status = await getRepositoryStatus(cwd);
      if (status.branch !== chat.branch || (chat.worktreePath && !await sameFilesystemPath(cwd, status.root))) {
        throw new DuoSetupMismatchError();
      }
    }
    return;
  }
  const receipt = store.conversationWorktrees.get(chat.id);
  if (receipt?.creationState !== "created" || receipt.ownershipToken !== plan.cleanupWorktreeToken
    || receipt.branch !== plan.plannedBranch || !await sameFilesystemPath(cwd, receipt.path)) throw new DuoSetupMismatchError();
  const state = await worktrees.inspectWorktree(
    store.projectPath(chat.projectId), cwd, receipt.branch, receipt.branchHead, receipt.worktreeId,
    receipt.repositoryIdentity, receipt.ownershipToken, receipt.filesystemReceipt,
  );
  if (state.state !== "registered" || state.identity.branch !== receipt.branch
    || state.identity.head !== receipt.branchHead || !await sameFilesystemPath(cwd, state.identity.path)) throw new DuoSetupMismatchError();
}

export async function resumeDuoSetup(
  store: RuntimeStore,
  worktrees: DuoWorktreeOperations,
  payload: Payload,
  receipt: DuoSetupReceipt,
  readySelection: (participant: Payload["sides"][number] | NonNullable<Payload["comparison"]>,
    expected: ModelSelection) => Promise<ModelSelection>,
): Promise<CreatedDuoConversations> {
  const launch = store.pairedLaunch(payload.launchId);
  if (hostToolDigest(payload) !== receipt.request) {
    throw new RuntimeRequestError("The Duo request changed. Resume with its original settings.", USER_CORRECTABLE_REQUEST);
  }
  const state = duoSetupState(store, launch, receipt);
  if (!state) throw new DuoSetupMismatchError();
  if (state === "waiting") {
    throw new RuntimeRequestError("Retry setup or continue without it in each paused Duo chat.", USER_CORRECTABLE_REQUEST);
  }
  const conversations = adopted(store, launch);
  const checks = await Promise.allSettled(participants(conversations).map(async (chat, index) => {
    const side = index < 2 ? payload.sides[index] : payload.comparison;
    if (!side) throw new DuoSetupMismatchError();
    await readySelection(side, chat.modelSelection);
    if (index < 2) await verifyCheckout(store, worktrees, launch.plans[index]!, chat);
  }));
  const failures = checks.filter((result): result is PromiseRejectedResult => result.status === "rejected");
  const cleanup = failures.find(({ reason }) => isGitProcessTreeTerminationFailure(reason));
  if (cleanup) throw cleanup.reason;
  if (failures.some(({ reason }) => isMismatch(reason))) throw new DuoSetupMismatchError();
  if (failures.length) throw failures[0]!.reason;
  return conversations;
}

export function verifyDuoAdmission(
  store: RuntimeStore,
  payload: Payload,
  receipt: DuoSetupReceipt,
  conversations: CreatedDuoConversations,
): void {
  if (hostToolDigest(payload) !== receipt.request
    || duoSetupState(store, store.pairedLaunch(payload.launchId), receipt) !== "ready") throw new DuoSetupMismatchError();
  try {
    for (const chat of participants(conversations)) store.conversationPath(chat.id);
  } catch (error) {
    if (isMismatch(error)) throw new DuoSetupMismatchError();
    throw error;
  }
}
