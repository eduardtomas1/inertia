import { useState, type Dispatch, type SetStateAction } from "react";

import type { AppView } from "../appView";
import { useStableActions } from "./useStableController";

export function useTaskNavigation({ view, setView, setFocusAddRequest }: {
  view: AppView;
  setView: (view: AppView) => void;
  setFocusAddRequest: Dispatch<SetStateAction<number>>;
}) {
  const [openTaskRequest, setOpenTaskRequest] = useState<{ id: string; nonce: number } | null>(null);
  if (view !== "tasks" && openTaskRequest !== null) setOpenTaskRequest(null);
  const actions = useStableActions({
    openTasks: () => setView("tasks"),
    openTask: (id: string) => {
      setOpenTaskRequest((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }));
      setView("tasks");
    },
    addTask: () => {
      setFocusAddRequest((request) => request + 1);
      setView("tasks");
    },
  });
  return { openTaskRequest, ...actions };
}

export type TaskNavigation = ReturnType<typeof useTaskNavigation>;
