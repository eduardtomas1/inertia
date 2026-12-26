import { CircleAlert } from "lucide-react";
import { StatusItem } from "../status-surface/StatusSurface";
import { LoadingMark } from "../ui";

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
