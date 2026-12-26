import { lazy, Suspense } from "react";
import type { AgentTurn, ModelBackendProfileView, ProviderInfo } from "@shared/contracts";
import { backendRouteKind } from "../../utils/backendRouteState";
import { turnFailure, turnFailureGuidance } from "../../utils/turnFailureGuidance";
import { TurnFailureNotice } from "./TurnFailureNotice";
import type { ComposerProps } from "./types";

const LimitResetStatus = lazy(async () => ({ default: (await import("../status-surface/LimitResetStatus")).LimitResetStatus }));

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
  if (!onLimitResetCommand || providerHandoffPending) return null;
  if (latestTurn?.status !== "failed" && latestTurnSummary?.status !== "failed") return null;
  return (
    <Suspense fallback={null}>
      <LimitResetStatus
        conversationId={conversation.id}
        latestTurnId={latestTurn?.id ?? latestTurnSummary?.id ?? null}
        snoozedUntil={conversation.snoozedUntil ?? null}
        disabled={disabled || running}
        providerState={`${conversationProvider?.canRun ?? false}:${conversationProvider?.metadataState.rateLimits.updatedAt ?? ""}`}
        onCommand={onLimitResetCommand}
        onContinueElsewhere={onContinueElsewhere}
      />
    </Suspense>
  );
}
