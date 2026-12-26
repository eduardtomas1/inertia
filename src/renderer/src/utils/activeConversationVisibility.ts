import type { AppView } from "../appView";

export function activeConversationIsVisible(input: {
  view: AppView;
  commitDialogOpen: boolean;
  dailyWorkOpen?: boolean;
  pullRequestDialogOpen: boolean;
  multiSpawnOpen: boolean;
  paletteOpen: boolean;
  providerAuthOpen: boolean;
  mobileSidebarOpen: boolean;
  helpOpen?: boolean;
  usageOpen?: boolean;
}): boolean {
  return input.view === "workspace"
    && !input.commitDialogOpen
    && !input.dailyWorkOpen
    && !input.pullRequestDialogOpen
    && !input.multiSpawnOpen
    && !input.paletteOpen
    && !input.providerAuthOpen
    && !input.mobileSidebarOpen
    && !input.helpOpen
    && !input.usageOpen;
}
