import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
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
}

export const SidebarProfilesContext = createContext<SidebarProfiles | null>(null);

export function useSidebarProfiles(): SidebarProfiles {
  const profiles = useContext(SidebarProfilesContext);
  if (!profiles) throw new Error("Profiles are only available inside SidebarProfilesProvider.");
  return profiles;
}

export function SidebarProfilesProvider({
  platform,
  snapshot,
  run,
  children,
}: {
  platform: string;
  snapshot: AppSnapshot | null;
  run: (key: string, command: CommandWithoutId, options?: { passive?: boolean }) => Promise<unknown>;
  children: ReactNode;
}): React.JSX.Element {
  const workScope = useWorkScope(snapshot);
  const send = (command: CommandWithoutId): void => {
    void run(command.type, command, { passive: true }).catch(() => undefined);
  };
  const actions = useStableActions<ProfileActions>({
    create: (profileId, draft) => {
      send({ type: "project-profile.create", payload: { profileId, ...draft } });
    },
    update: (profileId, update) => {
      send({ type: "project-profile.update", payload: { profileId, ...update } });
    },
    remove: (profileId) => {
      send({ type: "project-profile.delete", payload: { profileId } });
    },
    reorder: (profileIds) => {
      send({ type: "project-profile.reorder", payload: { profileIds: [...profileIds] } });
    },
  });
  useEffect(() => provideProfileShortcutHandler((shortcut) => (
    shortcut.kind === "step" ? workScope.step(shortcut.step) : workScope.selectAt(shortcut.index)
  )), [workScope]);
  const profiles = useMemo(() => ({ platform, workScope, actions }), [actions, platform, workScope]);
  return <SidebarProfilesContext.Provider value={profiles}>{children}</SidebarProfilesContext.Provider>;
}
