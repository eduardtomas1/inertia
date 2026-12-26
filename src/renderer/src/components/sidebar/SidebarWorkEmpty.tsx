import type { WorkScope } from "../../utils/workScope";

export function SidebarWorkEmpty({
  searching,
  hasProjects,
  scope,
}: {
  searching: boolean;
  hasProjects: boolean;
  scope: WorkScope;
}): React.JSX.Element {
  const emptyProfile = scope.profile !== null && scope.projectIds?.size === 0;
  return (
    <div className="sidebar-empty">
      <span>{searching ? "No matching work" : !hasProjects ? "No projects yet"
        : emptyProfile ? `Double-click ${scope.name} below to choose its projects`
          : scope.name ? `No work in ${scope.name}` : "No work yet"}</span>
    </div>
  );
}
