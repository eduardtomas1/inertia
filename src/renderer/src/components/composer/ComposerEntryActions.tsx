import { memo, Suspense } from "react";
import { Plus } from "lucide-react";
import type { ChatAttachment, ProviderInfo } from "@shared/contracts";
import { MAX_ATTACHMENT_COUNT } from "@shared/attachments";
import type { AgentTurnStatus } from "../../../../shared/turn-lifecycle";
import {
  supportsActiveParentFollowUp,
  type ComposerPrimaryActionState,
} from "../../utils/composerPrimaryAction";
import { IconButton } from "../ui";
import { lazySurface } from "../lazySurface";
import { failedControl } from "../surfaceFailure";
import { ComposerSurfaceFailure } from "./composerSurfaceFailure";
import { ComposerSendActionsFallback } from "./ComposerSendActionsFallback";
import type { ComposerCompactOnReturnAction } from "./ComposerSendActions";
import type { QueueCommandRunner, QueuedMessageEdit } from "./runtimeQueueClient";

const ComposerSendActions = lazySurface(async () => ({
  default: (await import("./ComposerSendActions")).ConversationComposerSendActions,
}), ({ compactOnReturn, ...actions }, retry) => (
  <>
    <ComposerSurfaceFailure name="The message queue" onRetry={retry} />
    <ComposerSendActionsFallback {...actions} compactOnReturnMode={compactOnReturn?.mode ?? null} />
  </>
));

const SnapshotControl = lazySurface(async () => ({ default: (await import("./SnapshotControl")).SnapshotControl }), failedControl("Snapshots"));

function attachLabel({
  running,
  queues,
  followUpImages,
  imageInputUnavailableReason,
}: {
  running: boolean;
  queues: boolean;
  followUpImages: boolean;
  imageInputUnavailableReason: string | null;
}): string {
  if (running && queues) {
    if (imageInputUnavailableReason) return `Attach documents or spreadsheets to queue. ${imageInputUnavailableReason}`;
    return followUpImages ? "Attach follow-up images, or documents to queue" : "Attach images or documents to queue";
  }
  if (running) {
    if (imageInputUnavailableReason) return `Attach images. ${imageInputUnavailableReason}`;
    return followUpImages ? "Attach follow-up images" : "Attach queued images";
  }
  return imageInputUnavailableReason
    ? `Attach documents or spreadsheets. ${imageInputUnavailableReason}`
    : "Attach images, documents, or spreadsheets";
}

export const ComposerAttachAction = memo(function ComposerAttachAction({
  running,
  queues,
  canSteer,
  latestHarnessId,
  imageInputUnavailableReason,
  attachmentCount,
  attachmentDisabled,
  onChooseAttachments,
}: {
  running: boolean;
  queues: boolean;
  canSteer: boolean | undefined;
  latestHarnessId: string | null;
  imageInputUnavailableReason: string | null;
  attachmentCount: number;
  attachmentDisabled: boolean;
  onChooseAttachments: () => Promise<void>;
}): React.JSX.Element {
  return (
    <div className="composer-attach-actions" role="group" aria-label="Attach">
      <IconButton
        label={attachLabel({
          running,
          queues,
          followUpImages: canSteer ?? supportsActiveParentFollowUp(latestHarnessId),
          imageInputUnavailableReason,
        })}
        onClick={() => void onChooseAttachments()}
        disabled={
          attachmentDisabled
          || attachmentCount >= MAX_ATTACHMENT_COUNT
          || (running && !queues && imageInputUnavailableReason !== null)
        }
      >
        <Plus size={16} />
      </IconButton>
    </div>
  );
});

export interface ComposerMessageActionsProps {
  conversationId: string;
  attachmentCount: number;
  attachmentDisabled: boolean;
  imageInputUnavailableReason: string | null;
  primaryAction: ComposerPrimaryActionState;
  compactOnReturn?: ComposerCompactOnReturnAction | null;
  compacting?: boolean;
  canSendQueuedNow: boolean;
  running: boolean;
  canSteer?: boolean;
  canInterrupt?: boolean;
  hasPendingQuestionOrApproval?: boolean;
  resuming?: boolean;
  onResume?: () => Promise<unknown>;
  providers?: readonly ProviderInfo[];
  queueHost?: HTMLElement | null;
  editBannerHost?: HTMLElement | null;
  queuedTurnId: string | null;
  queuedTurnStatus: AgentTurnStatus | null;
  queuedTurnAuthoritative: boolean;
  onSendQueued: (content: string, attachments: ChatAttachment[]) => Promise<unknown>;
  onQueueCommand?: QueueCommandRunner;
  queueEdit?: QueuedMessageEdit;
  onReleaseAttachment: (attachmentId: string) => Promise<void>;
  onSubmit: () => Promise<void>;
  onStop: () => Promise<void>;
  onFocusInput?: () => void;
  awaitingInput?: boolean;
}

export const ComposerMessageActions = memo(function ComposerMessageActions({
  conversationId,
  attachmentCount,
  attachmentDisabled,
  imageInputUnavailableReason,
  primaryAction,
  compactOnReturn = null,
  compacting = false,
  queuedTurnId,
  queuedTurnStatus,
  queuedTurnAuthoritative,
  onSubmit,
  onStop,
  onFocusInput,
  awaitingInput = false,
  ...sendActions
}: ComposerMessageActionsProps): React.JSX.Element {
  return (
    <div className="composer-input-actions" role="group" aria-label="Message actions">
      <Suspense fallback={null}>
        <SnapshotControl
          conversationId={conversationId}
          disabled={attachmentDisabled || attachmentCount >= MAX_ATTACHMENT_COUNT || imageInputUnavailableReason !== null}
        />
      </Suspense>
      <Suspense
        fallback={(
          <ComposerSendActionsFallback
            primaryAction={primaryAction}
            compactOnReturnMode={compactOnReturn?.mode ?? null}
            compacting={compacting}
            onSubmit={onSubmit}
            onStop={onStop}
            onFocusInput={onFocusInput}
            awaitingInput={awaitingInput}
          />
        )}
      >
        <ComposerSendActions
          {...sendActions}
          conversationId={conversationId}
          primaryAction={primaryAction}
          latestTurnId={queuedTurnId}
          latestTurnStatus={queuedTurnStatus}
          latestTurnAuthoritative={queuedTurnAuthoritative}
          compactOnReturn={compactOnReturn}
          compacting={compacting}
          onSubmit={onSubmit}
          onStop={onStop}
          onFocusInput={onFocusInput}
          awaitingInput={awaitingInput}
        />
      </Suspense>
    </div>
  );
});
