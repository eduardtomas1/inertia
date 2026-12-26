import type { ComponentPropsWithoutRef } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";

export function SettingsIndexRow({
  icon: Icon,
  label,
  summary,
  ...button
}: {
  icon: LucideIcon;
  label: string;
  summary: string | null;
} & Omit<ComponentPropsWithoutRef<"button">, "children" | "className" | "type">): React.JSX.Element {
  return (
    <button type="button" className="settings-index-row" aria-label={summary ? `${label}, ${summary}` : undefined} {...button}>
      <Icon size={16} aria-hidden="true" />
      <span className="settings-index-label">{label}</span>
      {summary && <span className="settings-index-summary">{summary}</span>}
      <ChevronRight size={14} aria-hidden="true" className="settings-index-chevron" />
    </button>
  );
}
