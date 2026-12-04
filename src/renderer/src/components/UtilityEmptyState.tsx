import type { ReactNode } from "react";
import clsx from "clsx";
import type { LucideIcon } from "lucide-react";

import "./UtilityEmptyState.css";

export interface UtilityEmptyStateAction {
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
  onClick: () => void;
}

export function UtilityEmptyState({
  icon: Icon,
  title,
  detail,
  action,
  headingLevel = 2,
  className,
  role,
}: {
  icon: LucideIcon;
  title: string;
  detail: ReactNode;
  action?: UtilityEmptyStateAction | null;
  headingLevel?: 2 | 3;
  className?: string;
  role?: "status" | "alert";
}): React.JSX.Element {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const ActionIcon = action?.icon;
  return (
    <div className={clsx("utility-empty", className)} role={role}>
      <Icon className="utility-empty-icon" size={48} strokeWidth={1.25} aria-hidden="true" />
      <Heading className="utility-empty-title">{title}</Heading>
      <p className="utility-empty-detail">{detail}</p>
      {action && (
        <button type="button" className="secondary-button utility-empty-action" disabled={action.disabled} onClick={action.onClick}>
          {ActionIcon && <ActionIcon size={14} aria-hidden="true" />}
          {action.label}
        </button>
      )}
    </div>
  );
}
