import { CircleAlert } from "lucide-react";
import { StatusAction, StatusItem } from "../status-surface/StatusSurface";

export function CompactOnReturnFailure({
  message,
  disabled,
  onSendWithoutCompacting,
  onTryAgain,
}: {
  message: string;
  disabled: boolean;
  onSendWithoutCompacting: () => void;
  onTryAgain: () => void;
}): React.JSX.Element {
  return (
    <StatusItem
      id="compact-on-return-failure"
      kind="error"
      takesOver
      tone="danger"
      icon={<CircleAlert size={16} />}
      title="Could not compact"
      detail={message}
      attributes={{ "data-compact-failure": "" }}
      actions={(
        <>
          <StatusAction aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onTryAgain(); }}>Try again</StatusAction>
          <StatusAction
            emphasis="primary"
            aria-disabled={disabled || undefined}
            onClick={() => { if (!disabled) onSendWithoutCompacting(); }}
          >
            Send without compacting
          </StatusAction>
        </>
      )}
    />
  );
}
