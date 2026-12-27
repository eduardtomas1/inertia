import { useState } from "react";
import { Check, CircleAlert } from "lucide-react";
import { LiveElapsed } from "../LiveElapsed";
import { StatusItem } from "../status-surface/StatusSurface";
import { LoadingMark } from "../ui";
import type { ComposerCompactNotice } from "./useComposerCompaction";

export function ComposerErrorStatus({
  id,
  title,
  message,
  onDismiss,
}: {
  id: string;
  title: string;
  message: string;
  onDismiss?: () => void;
}): React.JSX.Element {
  return (
    <StatusItem
      id={id}
      kind="error"
      takesOver
      tone="danger"
      icon={<CircleAlert size={16} />}
      title={title}
      detail={message}
      announcement={`${title}. ${message}`}
      dismiss={onDismiss && { label: "Dismiss", onDismiss }}
      attributes={{ "data-composer-error": id }}
    />
  );
}

export function AttachmentImportStatus(): React.JSX.Element {
  return (
    <StatusItem
      id="attachments-importing"
      kind="activity"
      icon={<LoadingMark size={14} aria-hidden="true" />}
      title="Adding attachments…"
      busy
    />
  );
}

export function RouteCheckStatus({ title }: { title: string }): React.JSX.Element {
  return (
    <StatusItem
      id="route-check"
      kind="route"
      icon={<LoadingMark size={14} aria-hidden="true" />}
      title={title}
      busy
      attributes={{ "data-route-check": "" }}
    />
  );
}

function CompactionProgress({ message, since }: { message: string; since: string | null }): React.JSX.Element {
  const [shown] = useState(() => new Date().toISOString());
  return (
    <StatusItem
      id="composer-compaction"
      kind="activity"
      icon={<LoadingMark size={14} aria-hidden="true" />}
      title={message}
      detail={<LiveElapsed startedAt={since ?? shown} />}
      announcement={message}
      busy
      attributes={{ "data-compaction": "working" }}
    />
  );
}

export function CompactionStatus({
  notice,
  onDismiss,
}: {
  notice: ComposerCompactNotice;
  onDismiss: () => void;
}): React.JSX.Element {
  if (notice.kind === "error") {
    return <ComposerErrorStatus id="composer-compaction" title="Could not compact" message={notice.message} onDismiss={onDismiss} />;
  }
  if (notice.kind === "working") return <CompactionProgress message={notice.message} since={notice.since ?? null} />;
  return (
    <StatusItem
      id="composer-compaction"
      kind="routine"
      icon={<Check size={16} />}
      title="Compacted"
      detail={notice.message}
      dismiss={{ label: "Dismiss", onDismiss }}
      attributes={{ "data-compaction": "success" }}
    />
  );
}
