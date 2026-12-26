import { useMemo } from "react";

import { useStableController } from "../../hooks/useStableController";
import type { WorkspaceSceneProps } from "../WorkspaceScene";
import { createWorkspaceSceneModel, type WorkspaceSceneModelInput } from "./createWorkspaceSceneModel";

export function useWorkspaceSceneModel(input: WorkspaceSceneModelInput): WorkspaceSceneProps {
  const stableInput = useStableController(input);
  return useMemo(() => createWorkspaceSceneModel(stableInput), [stableInput]);
}
