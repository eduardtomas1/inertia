import { Check, CircleAlert } from "lucide-react";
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
      tone="danger"
      icon={<CircleAlert size={16} />}
      title={title}
      detail={message}
      announcement={`${title}. ${message}`}
      dismiss={onDismiss && { label: "Dismiss", onDismiss }}
      attributes={{ "data-composer-error": id }}
    >
      <p className="status-panel-text">{message}</p>
    </StatusItem>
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
  if (notice.kind === "working") {
    return (
      <StatusItem
        id="composer-compaction"
        kind="activity"
        icon={<LoadingMark size={14} aria-hidden="true" />}
        title={notice.message}
        busy
        attributes={{ "data-compaction": "working" }}
      />
    );
  }
  return (
    <StatusItem
      id="composer-compaction"
      kind="notice"
      icon={<Check size={16} />}
      title="Compacted"
      detail={notice.message}
      dismiss={{ label: "Dismiss", onDismiss }}
      attributes={{ "data-compaction": "success" }}
    >
      <p className="status-panel-text">{notice.message}</p>
    </StatusItem>
  );
}
