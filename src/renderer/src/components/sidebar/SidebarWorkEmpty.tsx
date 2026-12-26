import type { WorkScope } from "../../utils/workScope";

export function SidebarWorkEmpty({
  searching,
  hasProjects,
  scope,
  onChooseProjects,
}: {
  searching: boolean;
  hasProjects: boolean;
  scope: WorkScope;
  onChooseProjects: (() => void) | undefined;
}): React.JSX.Element {
  const emptyProfile = !searching && hasProjects && scope.profile !== null && scope.projectIds?.size === 0;
  const message = searching ? "No matching work"
    : !hasProjects ? "No projects yet"
      : emptyProfile ? `No projects in ${scope.name}`
        : scope.name ? `No work in ${scope.name}` : "No work yet";
  return (
    <div className="sidebar-empty">
      <span>{message}</span>
      {emptyProfile && onChooseProjects && (
        <button type="button" className="secondary-button" onClick={onChooseProjects}>Choose projects</button>
      )}
    </div>
  );
}
