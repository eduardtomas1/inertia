import { CircleAlert } from "lucide-react";

import type { TurnFailureAction, TurnFailureGuidance } from "../../utils/turnFailureGuidance";
import { StatusAction, StatusItem } from "../status-surface/StatusSurface";

export function TurnFailureNotice({
  guidance,
  disabled,
  onAction,
}: {
  guidance: TurnFailureGuidance;
  disabled: boolean;
  onAction: (action: TurnFailureAction) => void;
}): React.JSX.Element {
  const action = guidance.action;
  return (
    <StatusItem
      id="route-problem"
      kind="route"
      tone="attention"
      icon={<CircleAlert size={16} />}
      title={guidance.title}
      detail={guidance.detail}
      attributes={{ "data-route-problem": "" }}
      actions={action && (
        <StatusAction
          emphasis="primary"
          aria-disabled={disabled || undefined}
          onClick={() => { if (!disabled) onAction(action); }}
        >
          {action.label}
        </StatusAction>
      )}
    >
      <p className="status-panel-text">{guidance.detail}</p>
    </StatusItem>
  );
}
