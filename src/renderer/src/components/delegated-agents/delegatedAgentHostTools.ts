import type { TurnArtifactTarget, TurnFileOpener } from "../../hooks/workspace-tools/useTurnArtifacts";

export interface DelegatedAgentHostTools {
  openTurnDiff: (turnId: string, path?: string, target?: TurnArtifactTarget) => unknown;
  compareTurnArtifacts: (earlierTurnId: string, laterTurnId: string, target?: TurnArtifactTarget) => unknown;
  openTurnFile: TurnFileOpener;
}
