import { useCallback, useMemo } from "react";

import type { ServerEvent } from "@shared/contracts";
import type { ProjectProfileDraft } from "@shared/project-profiles";

import type { ProfileActions } from "../components/sidebar/profilePresentation";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import type { PaletteWorkspaceCommand } from "../utils/paletteWorkspaceCommands";
import { profilePaletteCommands } from "../utils/profilePaletteCommands";
import { profileShortcutLabel } from "../utils/profileShortcuts";
import { useStableActions } from "./useStableController";
import type { WorkScopeController } from "./useWorkScope";

const NO_COMMANDS: PaletteWorkspaceCommand[] = [];

export interface ProfileControls {
  actions: ProfileActions;
  chipShortcutLabel: (index: number) => string | undefined;
  swipeEnabled: boolean;
  paletteCommands: PaletteWorkspaceCommand[];
}

export function useProfileControls(input: {
  platform: string;
  workScope: WorkScopeController;
  paletteOpen: boolean;
  run: (key: string, command: CommandWithoutId, options?: { passive?: boolean }) => Promise<ServerEvent>;
}): ProfileControls {
  const { platform, workScope, paletteOpen, run } = input;
  const send = (command: CommandWithoutId): void => {
    void run(command.type, command, { passive: true }).catch(() => undefined);
  };
  const actions = useStableActions<ProfileActions>({
    create: (profileId: string, draft: ProjectProfileDraft) => {
      send({ type: "project-profile.create", payload: { profileId, ...draft } });
    },
    update: (profileId: string, update: Partial<ProjectProfileDraft>) => {
      send({ type: "project-profile.update", payload: { profileId, ...update } });
    },
    remove: (profileId: string) => {
      send({ type: "project-profile.delete", payload: { profileId } });
    },
    reorder: (profileIds: readonly string[]) => {
      send({ type: "project-profile.reorder", payload: { profileIds: [...profileIds] } });
    },
  });
  const chipShortcutLabel = useCallback(
    (index: number) => profileShortcutLabel(platform, { kind: "index", index }),
    [platform],
  );
  const paletteCommands = useMemo(
    () => paletteOpen
      ? profilePaletteCommands({
          platform,
          scope: workScope.scope,
          profiles: workScope.profiles,
          order: workScope.order,
          select: workScope.select,
          step: workScope.step,
        })
      : NO_COMMANDS,
    [paletteOpen, platform, workScope],
  );
  return { actions, chipShortcutLabel, swipeEnabled: platform === "darwin", paletteCommands };
}
