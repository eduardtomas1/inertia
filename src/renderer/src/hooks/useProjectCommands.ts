import type { Project } from "@shared/contracts";
import type { ProjectAppearancePatch } from "@shared/project-preferences";

import type { CommandRunner, CommandWithoutId } from "../lib/runtimeCommands";
import { useStableActions } from "./useStableController";

type ProjectUpdate = Omit<
  Extract<CommandWithoutId, { type: "project.update" }>["payload"],
  "projectId"
>;

export function useProjectCommands({ run, confirmDestructiveActions }: {
  run: CommandRunner;
  confirmDestructiveActions: boolean;
}) {
  const update = (project: Project, change: ProjectUpdate, options?: Parameters<CommandRunner>[2]) =>
    run("project.update", {
      type: "project.update",
      payload: { projectId: project.id, ...change },
    }, options);
  const updateQuietly = (project: Project, change: ProjectUpdate): void => {
    void update(project, change).catch(() => undefined);
  };
  return useStableActions({
    onRenameProject: (project: Project, name: string) => updateQuietly(project, { name }),
    onSetProjectGrouping: (project: Project, groupingMode: Project["groupingMode"]) =>
      updateQuietly(project, { groupingMode }),
    onSetProjectGitRepositoryLimit: (project: Project, gitRepositoryLimit: number) =>
      updateQuietly(project, { gitRepositoryLimit }),
    onUpdateProjectAppearance: async (project: Project, appearance: ProjectAppearancePatch) => {
      await update(project, { appearance }, { reportError: false });
    },
    onRemoveProject: (project: Project) => {
      const confirmed = !confirmDestructiveActions
        || window.confirm(
          `Remove “${project.name}” from Inertia? Files on disk will not be deleted.`,
        );
      if (confirmed) {
        void run("project.remove", {
          type: "project.remove",
          payload: { projectId: project.id },
        }).catch(() => undefined);
      }
    },
  });
}
