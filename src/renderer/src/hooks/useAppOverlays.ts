import { useState } from "react";

import type { AppView } from "../appView";
import { useHelpGuideOpen } from "./useHelpGuideOpen";
import { useStableController } from "./useStableController";

export function useAppOverlays(view: AppView) {
  const [commitDialogOpen, setCommitDialogOpen] = useState(false);
  const [dailyWorkOpen, setDailyWorkOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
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
    addProjectOpen,
    setAddProjectOpen,
    tasksFocusAddRequest,
    setTasksFocusAddRequest,
    helpOpen,
  });
}

export type AppOverlays = ReturnType<typeof useAppOverlays>;
