import { createContext, useContext, useEffect, useMemo } from "react";
import type { AppSnapshot } from "@shared/contracts";

import { useStableActions } from "../../hooks/useStableController";
import { useWorkScope, type WorkScopeController } from "../../hooks/useWorkScope";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { provideProfileShortcutHandler } from "../../utils/profileShortcuts";
import type { ProfileActions } from "./profilePresentation";

export interface SidebarProfiles {
  platform: string;
  workScope: WorkScopeController;
  actions: ProfileActions;
  confirmDelete: boolean;
}

export const SidebarProfilesContext = createContext<SidebarProfiles | null>(null);

export function useSidebarProfiles(): SidebarProfiles {
  const profiles = useContext(SidebarProfilesContext);
  if (!profiles) throw new Error("Profiles are only available inside SidebarProfilesContext.");
  return profiles;
}

export function useSidebarProfilesController({
  platform,
  snapshot,
  openProjectId,
  run,
}: {
  platform: string;
  snapshot: AppSnapshot | null;
  openProjectId: string | null;
  run: (key: string, command: CommandWithoutId, options?: { passive?: boolean }) => Promise<unknown>;
}): SidebarProfiles {
  const send = (command: CommandWithoutId): Promise<void> => (
    run(command.type, command, { passive: true }).then(() => undefined)
  );
  const sendQuietly = (command: CommandWithoutId): void => {
    void send(command).catch(() => undefined);
  };
  const actions = useStableActions<ProfileActions>({
    create: (profileId, draft) => send({ type: "project-profile.create", payload: { profileId, ...draft } }),
    update: (profileId, update) => send({ type: "project-profile.update", payload: { profileId, ...update } }),
    setProject: (profileId, projectId, included) => send({
      type: included ? "project-profile.project.add" : "project-profile.project.remove",
      payload: { profileId, projectId },
    }),
    move: (profileId, offset) => {
      sendQuietly({ type: "project-profile.move", payload: { profileId, offset } });
    },
    remove: (profileId) => {
      sendQuietly({ type: "project-profile.delete", payload: { profileId } });
    },
  });
  const workScope = useWorkScope(snapshot, openProjectId, actions.setProject);
  useEffect(() => provideProfileShortcutHandler((shortcut) => (
    shortcut.kind === "step" ? workScope.step(shortcut.step) : workScope.selectAt(shortcut.index)
  )), [workScope]);
  const confirmDelete = snapshot?.settings.confirmDestructiveActions ?? true;
  return useMemo(
    () => ({ platform, workScope, actions, confirmDelete }),
    [actions, confirmDelete, platform, workScope],
  );
}
