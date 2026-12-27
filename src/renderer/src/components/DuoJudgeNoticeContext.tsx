import { createContext, Suspense, useContext } from "react";
import type { ThreadStatus } from "@shared/contracts";
import type { DuoJudgeNotices } from "../hooks/useDuoLaunchWatch";
import { lazySurface } from "./lazySurface";
import { failedNotice } from "./surfaceFailure";

const DuoJudgeNotice = lazySurface(async () => ({
  default: (await import("./DuoJudgeNotice")).DuoJudgeNotice,
}), failedNotice("The comparison"));

export const DuoJudgeNoticeContext = createContext<DuoJudgeNotices | null>(null);

export function useDuoJudgeNotices(): DuoJudgeNotices | null {
  return useContext(DuoJudgeNoticeContext);
}

export function DuoJudgeNoticeSlot({
  conversationId,
  conversationStatus,
}: {
  conversationId: string;
  conversationStatus: ThreadStatus;
}): React.JSX.Element | null {
  const notices = useDuoJudgeNotices();
  const entry = notices?.comparisonForConversation(conversationId) ?? null;
  const pendingAction = entry ? notices?.pendingAction(entry.launchId) ?? null : null;
  if (
    !notices
    || !entry
    || entry.comparison.state === "cancelled"
    || (
      entry.comparison.state === "completed"
      && notices.verdictDismissed(entry.launchId, conversationId)
    )
  ) return null;
  return (
    <Suspense fallback={null}>
      <DuoJudgeNotice
        entry={entry}
        conversationStatus={conversationStatus}
        pendingAction={pendingAction}
        onRetry={() => {
          void notices.retry(entry.launchId);
        }}
        onCancel={() => {
          void notices.cancel(entry.launchId);
        }}
        onOpenJudge={notices.openJudge}
        onReadVerdict={(judgeConversationId) => {
          notices.dismissVerdict(entry.launchId, conversationId);
          notices.openJudge(judgeConversationId);
        }}
        onDismiss={() => {
          notices.dismissVerdict(entry.launchId, conversationId);
        }}
      />
    </Suspense>
  );
}
