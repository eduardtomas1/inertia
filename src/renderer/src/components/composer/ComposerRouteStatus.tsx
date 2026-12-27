import { Clock } from "lucide-react";
import type { AgentTurn, ModelBackendProfileView, ProviderInfo } from "@shared/contracts";
import { backendRouteKind } from "../../utils/backendRouteState";
import { turnFailure, turnFailureGuidance } from "../../utils/turnFailureGuidance";
import { loadLimitResetStatus } from "../status-surface/loadRequestStatuses";
import { StatusAction, StatusItem } from "../status-surface/StatusSurface";
import { useDeferred } from "../status-surface/useDeferred";
import { TurnFailureNotice } from "./TurnFailureNotice";
import type { ComposerProps } from "./types";

export function ComposerRouteStatus({
  conversation,
  latestTurn,
  latestTurnSummary,
  selectedBackendProfile,
  conversationProvider,
  providerHandoffPending,
  disabled,
  running,
  onOpenBackendSetup,
  onLimitResetCommand,
  onContinueElsewhere,
}: {
  conversation: ComposerProps["conversation"];
  latestTurn: AgentTurn | null;
  latestTurnSummary: ComposerProps["latestTurnSummary"];
  selectedBackendProfile: ModelBackendProfileView | undefined;
  conversationProvider: ProviderInfo | undefined;
  providerHandoffPending: boolean;
  disabled: boolean;
  running: boolean;
  onOpenBackendSetup: ComposerProps["onOpenBackendSetup"];
  onLimitResetCommand: ComposerProps["onLimitResetCommand"];
  onContinueElsewhere: () => void;
}): React.JSX.Element | null {
  const checksLimit = Boolean(onLimitResetCommand) && !providerHandoffPending
    && (latestTurn?.status === "failed" || latestTurnSummary?.status === "failed");
  const limitControls = useDeferred(loadLimitResetStatus, checksLimit);
  const failureGuidance = turnFailureGuidance(
    turnFailure(latestTurnSummary?.status === "failed" ? latestTurnSummary : latestTurn?.status === "failed" ? latestTurn : null),
    selectedBackendProfile
      ? {
          routeKind: backendRouteKind(selectedBackendProfile),
          protocol: selectedBackendProfile.protocol,
          backendProfileId: selectedBackendProfile.id,
          displayName: selectedBackendProfile.displayName,
          preset: selectedBackendProfile.preset,
          endpointHost: selectedBackendProfile.endpointHost,
        }
      : null,
  );
  if (failureGuidance && selectedBackendProfile && !providerHandoffPending) {
    return (
      <TurnFailureNotice
        guidance={failureGuidance}
        disabled={disabled}
        onAction={(action) => onOpenBackendSetup(
          selectedBackendProfile.id,
          action.kind === "replace-key" ? "key" : "models",
        )}
      />
    );
  }
  if (!onLimitResetCommand || !checksLimit || limitControls.state === "loading") return null;
  if (limitControls.state === "failed") {
    return (
      <StatusItem
        id={`limit:${conversation.id}`}
        kind="limit"
        tone="attention"
        icon={<Clock size={16} />}
        title="Could not check the usage limit"
        attributes={{ "data-limit-reset-state": "unloaded" }}
        actions={<StatusAction emphasis="primary" onClick={limitControls.retry}>Try again</StatusAction>}
      />
    );
  }
  return (
    <limitControls.value.LimitResetStatus
      conversationId={conversation.id}
      latestTurnId={latestTurn?.id ?? latestTurnSummary?.id ?? null}
      snoozedUntil={conversation.snoozedUntil ?? null}
      disabled={disabled || running}
      providerState={`${conversationProvider?.canRun ?? false}:${conversationProvider?.metadataState.rateLimits.updatedAt ?? ""}`}
      onCommand={onLimitResetCommand}
      onContinueElsewhere={onContinueElsewhere}
    />
  );
}
