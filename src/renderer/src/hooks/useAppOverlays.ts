import { useCallback, useState } from "react";

import type { AppView } from "../appView";
import type { CommandPaletteView } from "../components/CommandPalette";
import { useHelpGuideOpen } from "./useHelpGuideOpen";
import { useStableController } from "./useStableController";

export function useAppOverlays(view: AppView) {
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [dailyWorkOpen, setDailyWorkOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteView, setPaletteView] = useState<CommandPaletteView>("search");
  if (!paletteOpen && paletteView !== "search") setPaletteView("search");
  const chooseNewChatProject = useCallback((): void => {
    setPaletteView("new-chat");
    setPaletteOpen(true);
  }, []);
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [tasksFocusAddRequest, setTasksFocusAddRequest] = useState(0);
  if (view !== "tasks" && tasksFocusAddRequest !== 0) setTasksFocusAddRequest(0);
  const helpOpen = useHelpGuideOpen();
  return useStableController({
    commitDialogOpen,
    setCommitDialogOpen,
    dailyWorkOpen,
    setDailyWorkOpen,
    paletteOpen,
    setPaletteOpen,
    paletteView,
    chooseNewChatProject,
    addProjectOpen,
    setAddProjectOpen,
    tasksFocusAddRequest,
    setTasksFocusAddRequest,
    helpOpen,
  });
}

export type AppOverlays = ReturnType<typeof useAppOverlays>;
