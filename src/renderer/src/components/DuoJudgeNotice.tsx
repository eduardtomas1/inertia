import { Columns2 } from "lucide-react";
import type { ThreadStatus } from "@shared/contracts";
import type { DuoConversationComparison } from "../hooks/useDuoLaunchWatch";
import { StatusAction, StatusItem } from "./status-surface/StatusSurface";

type NoticeAction = "retry" | "cancel" | "open" | "read" | "dismiss";

interface NoticeCopy {
  tone: "muted" | "warning" | "failed";
  title: string;
  detail: string | null;
  actions: NoticeAction[];
}

function sideTurnFinished(
  entry: DuoConversationComparison,
  conversationStatus: ThreadStatus,
): boolean {
  return entry.sideStarted
    && conversationStatus !== "running"
    && conversationStatus !== "needs-input";
}

function failureCause(error: string | null): string | null {
  if (!error) return null;
  return error
    .replace(/^The judge (?:turn failed|could not start|input could not be assembled): /u, "");
}

function interruptionCause(error: string | null): string | null {
  return error || null;
}

export function duoJudgeNoticeCopy(
  entry: DuoConversationComparison,
  conversationStatus: ThreadStatus,
): NoticeCopy | null {
  const judge = entry.role === "judge";
  if (!judge && !sideTurnFinished(entry, conversationStatus)) return null;
  const { state, error } = entry.comparison;
  if (state === "completed") {
    return judge
      ? null
      : {
          tone: "muted",
          title: "Verdict is in",
          detail: null,
          actions: ["read", "dismiss"],
        };
  }
  if (state === "waiting") {
    if (error) {
      return {
        tone: "warning",
        title: "Judge is waiting for its folder",
        detail: null,
        actions: [judge ? "cancel" : "open"],
      };
    }
    if (entry.othersFinished) {
      return {
        tone: "muted",
        title: "Judge is starting",
        detail: null,
        actions: [judge ? "cancel" : "open"],
      };
    }
    return judge
      ? {
          tone: "muted",
          title: "Waiting for both chats to finish",
          detail: null,
          actions: ["cancel"],
        }
      : {
          tone: "muted",
          title: "Waiting for the other chat",
          detail: null,
          actions: ["open"],
        };
  }
  if (state === "dispatching" || state === "running") {
    return judge
      ? null
      : {
          tone: "muted",
          title: "Judge is comparing both chats",
          detail: null,
          actions: ["open"],
        };
  }
  if (state === "failed") {
    return {
      tone: "failed",
      title: "Judge didn't finish",
      detail: failureCause(error),
      actions: ["retry", "cancel"],
    };
  }
  if (state === "interrupted") {
    return {
      tone: "warning",
      title: "Judge was interrupted",
      detail: interruptionCause(error),
      actions: ["retry", "cancel"],
    };
  }
  return null;
}

export function DuoJudgeNotice({
  entry,
  conversationStatus,
  pendingAction,
  onRetry,
  onCancel,
  onOpenJudge,
  onReadVerdict,
  onDismiss,
}: {
  entry: DuoConversationComparison;
  conversationStatus: ThreadStatus;
  pendingAction: "retry" | "cancel" | null;
  onRetry: () => void;
  onCancel: () => void;
  onOpenJudge: (conversationId: string) => void;
  onReadVerdict: (conversationId: string) => void;
  onDismiss: () => void;
}): React.JSX.Element | null {
  const copy = duoJudgeNoticeCopy(entry, conversationStatus);
  if (!copy) return null;
  const judgeConversationId = entry.comparison.conversationId;
  const busy = pendingAction !== null;
  return (
    <StatusItem
      id={`duo-judge:${entry.launchId}`}
      kind={copy.tone === "muted" ? "routine" : "notice"}
      tone={copy.tone === "failed" ? "danger" : copy.tone === "warning" ? "attention" : "neutral"}
      icon={<Columns2 size={16} />}
      title={copy.title}
      detail={copy.detail ?? undefined}
      busy={busy}
      attributes={{ "data-duo-judge-notice": copy.tone }}
      dismiss={copy.actions.includes("dismiss") ? { label: "Dismiss verdict notice", onDismiss } : undefined}
      actions={copy.actions.some((action) => action !== "dismiss") ? copy.actions.map((action) => {
        if (action === "dismiss") return null;
        if (action === "retry") {
          return (
            <StatusAction key={action} emphasis="primary" aria-disabled={busy || undefined} onClick={busy ? undefined : onRetry}>
              {pendingAction === "retry" ? "Retrying…" : "Retry"}
            </StatusAction>
          );
        }
        if (action === "cancel") {
          return (
            <StatusAction key={action} emphasis="quiet" aria-disabled={busy || undefined} onClick={busy ? undefined : onCancel}>
              {pendingAction === "cancel" ? "Cancelling…" : "Cancel judge"}
            </StatusAction>
          );
        }
        return (
          <StatusAction
            key={action}
            emphasis={action === "read" ? "primary" : "secondary"}
            aria-disabled={!judgeConversationId || undefined}
            onClick={() => {
              if (!judgeConversationId) return;
              if (action === "read") onReadVerdict(judgeConversationId);
              else onOpenJudge(judgeConversationId);
            }}
          >
            {action === "read" ? "Read verdict" : "Open judge"}
          </StatusAction>
        );
      }) : undefined}
    >
      {copy.detail ? <p className="status-panel-text">{copy.detail}</p> : undefined}
    </StatusItem>
  );
}
