import type { WorkScope } from "../../utils/workScope";
import "./sidebar-matches-elsewhere.css";

export function SidebarMatchesElsewhere({
  scope,
  onSearchAll,
}: {
  scope: WorkScope;
  onSearchAll: () => void;
}): React.JSX.Element {
  return (
    <div className="sidebar-matches-elsewhere">
      <span role="status">{`More matches outside ${scope.name}`}</span>
      <button type="button" className="secondary-button" onClick={onSearchAll}>Search all projects</button>
    </div>
  );
}
