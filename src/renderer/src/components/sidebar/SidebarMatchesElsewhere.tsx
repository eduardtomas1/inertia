import type { WorkScope } from "../../utils/workScope";
import "./sidebar-matches-elsewhere.css";

export function SidebarMatchesElsewhere({
  scope,
  matchesHere,
  onSearchAll,
}: {
  scope: WorkScope;
  matchesHere: boolean;
  onSearchAll: () => void;
}): React.JSX.Element {
  return (
    <div className={matchesHere ? "sidebar-matches-elsewhere" : "sidebar-empty"}>
      <span role="status">{matchesHere ? `More matches outside ${scope.name}` : `Matches only outside ${scope.name}`}</span>
      <button type="button" className="secondary-button" onClick={onSearchAll}>Search all projects</button>
    </div>
  );
}
