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
  const emptyProfile = !searching && scope.profile !== null && scope.projectIds?.size === 0;
  const message = searching ? "No matching work"
    : emptyProfile ? `No projects in ${scope.name}`
      : !hasProjects ? "No projects yet"
        : scope.name ? `No work in ${scope.name}` : "No work yet";
  return (
    <div className="sidebar-empty">
      <span>{message}</span>
      {emptyProfile && hasProjects && onChooseProjects && (
        <button type="button" className="secondary-button" onClick={onChooseProjects}>Choose projects</button>
      )}
    </div>
  );
}
