import { CheckpointError } from "./checkpoints";
import { OrchestrationConflict } from "./orchestration-v2/types";
import { PortableHistoryBudgetError } from "./orchestration-v2/portable-history";
import { RecordNotFoundError } from "./database";
import { ConversationHistoryTooLargeError, ConversationProviderChangeError } from "./persistence/errors";
import { GitError } from "./git";
import { ConversationWorktreeRemovalError } from "./persistence/conversation-worktree-repository";
import { ProviderRuntimeError } from "./providers";
import { ReviewSummaryError } from "./review-summary";
import { TerminalError } from "./terminal";
import { WorkspaceError } from "./workspace";
import { BackendProfileControllerError } from "./runtime/backends/backend-profile-controller";
import { ProviderMaintenanceError } from "./provider/maintenance-controller";
import { WorkspacePathAuthorityError } from "./workspace-path-authority";
import { PromptPresetRepositoryError } from "./persistence/prompt-preset-repository";
import { TodoRepositoryError } from "./persistence/todo-repository";
import { CustomAgentRepositoryError } from "./persistence/custom-agent-repository";
import { ProjectProfileRepositoryError } from "./persistence/project-profile-repository";
import { LibraryRepositoryError } from "./persistence/library-repository";
import { ConversationAttachmentDiskFullError, ConversationAttachmentStorageFullError } from "../node/conversation-attachment-store-capacity";
import { DatabaseCompactionError } from "./persistence/database-compaction";
import {
  ATTACHMENT_RESOLUTION_PUBLIC_ERROR,
  AttachmentResolutionError,
} from "./runtime/attachments/attachment-errors";

export const MESSAGE_ADMISSION_UNAVAILABLE = "message-admission-unavailable";
export const USER_CORRECTABLE_REQUEST = "user-correctable";

export class RuntimeRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly delivery?: "ambiguous",
  ) {
    super(message);
  }
}

export function userCorrectableRuntimeError(error: unknown): boolean {
  return error instanceof PortableHistoryBudgetError || error instanceof TodoRepositoryError
    || error instanceof CustomAgentRepositoryError
    || error instanceof ProjectProfileRepositoryError
    || error instanceof LibraryRepositoryError
    || (error instanceof OrchestrationConflict && error.code === "checkout-changed")
    || error instanceof DatabaseCompactionError
    || (error instanceof RuntimeRequestError && error.code === USER_CORRECTABLE_REQUEST);
}

export function publicRuntimeError(error: unknown): string {
  if (error instanceof PortableHistoryBudgetError) return error.message;
  if (error instanceof OrchestrationConflict) {
    if (error.code === "cleanup-pending") return "The previous provider process has not been confirmed stopped. Wait for cleanup before starting another turn.";
    if (error.code === "command-conflict") return "This request identity was already used for different work. Refresh the chat before retrying.";
    if (error.code === "checkout-changed") return "This chat moved to another checkout while the message was being prepared. Send it again.";
    return "The chat changed while this request was being prepared. Refresh it before retrying.";
  }
  if (error instanceof AttachmentResolutionError) {
    return ATTACHMENT_RESOLUTION_PUBLIC_ERROR;
  }
  if (
    error instanceof RuntimeRequestError
    || error instanceof RecordNotFoundError
    || error instanceof ConversationHistoryTooLargeError
    || error instanceof ConversationProviderChangeError
    || error instanceof ConversationWorktreeRemovalError
    || error instanceof TerminalError
    || error instanceof GitError
    || error instanceof WorkspaceError
    || error instanceof CheckpointError
    || error instanceof ProviderRuntimeError
    || error instanceof ReviewSummaryError
    || error instanceof BackendProfileControllerError
    || error instanceof ProviderMaintenanceError
    || error instanceof WorkspacePathAuthorityError
    || error instanceof PromptPresetRepositoryError
    || error instanceof TodoRepositoryError
    || error instanceof CustomAgentRepositoryError
    || error instanceof ProjectProfileRepositoryError
    || error instanceof LibraryRepositoryError
    || error instanceof ConversationAttachmentDiskFullError
    || error instanceof ConversationAttachmentStorageFullError
    || error instanceof DatabaseCompactionError
  ) return error.message;
  return "The request could not be completed.";
}
