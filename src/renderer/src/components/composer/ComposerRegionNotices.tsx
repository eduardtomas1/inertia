import { lazy, Suspense } from "react";
import type { AgentInputRequest, ThreadStatus } from "@shared/contracts";
import type { ProviderMaintenanceNoticeProps } from "../ProviderMaintenanceNotice";
import { DuoJudgeNoticeSlot } from "../DuoJudgeNoticeContext";
import { PendingRequestNotices } from "../PendingRequestNotices";
import type { SecretRequestMessage } from "../../utils/response-timeline/secretRequests";
import { WorkspaceComposerBanners } from "./ComposerBannerDock";

const ProviderMaintenanceNotice = lazy(async () => ({
  default: (await import("../ProviderMaintenanceNotice")).ProviderMaintenanceNotice,
}));

export function ComposerRegionNotices({
  host,
  conversationId,
  conversationStatus,
  maintenance,
  inputRequest,
  secretRequest,
  secretRequestAnswerable,
  onReveal,
}: {
  host: HTMLElement | null;
  conversationId: string;
  conversationStatus: ThreadStatus;
  maintenance: ProviderMaintenanceNoticeProps | null;
  inputRequest: AgentInputRequest | null;
  secretRequest: SecretRequestMessage | null;
  secretRequestAnswerable: boolean;
  onReveal: (reveal: () => boolean) => void;
}): React.JSX.Element {
  return (
    <WorkspaceComposerBanners host={host}>
      {maintenance && (
        <Suspense fallback={null}>
          <ProviderMaintenanceNotice {...maintenance} />
        </Suspense>
      )}
      <PendingRequestNotices
        inputRequest={inputRequest}
        secretRequest={secretRequest}
        secretRequestAnswerable={secretRequestAnswerable}
        onReveal={onReveal}
      />
      <DuoJudgeNoticeSlot conversationId={conversationId} conversationStatus={conversationStatus} />
    </WorkspaceComposerBanners>
  );
}
