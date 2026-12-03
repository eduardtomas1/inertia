import { Users } from "lucide-react";
import { TooltipText } from "../TooltipText";
import "./SidebarSubagentBadge.css";

export function subagentsRunningLabel(count: number): string {
  return `${count} ${count === 1 ? "subagent" : "subagents"} running`;
}

export function SidebarSubagentBadge({ count }: { count: number }): React.JSX.Element | null {
  if (count <= 0) return null;
  const label = subagentsRunningLabel(count);
  return (
    <TooltipText className="sidebar-subagent-badge" role="img" aria-label={label} tooltip={label}>
      <Users size={14} aria-hidden="true" />
      {count}
    </TooltipText>
  );
}
