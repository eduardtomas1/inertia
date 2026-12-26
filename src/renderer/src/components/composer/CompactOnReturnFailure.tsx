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
      tone="danger"
      icon={<CircleAlert size={16} />}
      title="Could not compact"
      detail={message}
      attributes={{ "data-compact-failure": "" }}
      actions={(
        <>
          <StatusAction disabled={disabled} onClick={onTryAgain}>Try again</StatusAction>
          <StatusAction emphasis="primary" disabled={disabled} onClick={onSendWithoutCompacting}>Send without compacting</StatusAction>
        </>
      )}
    />
  );
}
