import { Suspense } from "react";
import type { AppSettings, AppSnapshot, Conversation } from "@shared/contracts";

import type { MainWindowTargetAppActions } from "../../hooks/useMainWindowTargets";
import { useStableActions } from "../../hooks/useStableController";
import type { PanePlacement } from "./types";
import { lazySurface } from "../lazySurface";
import { failedQuietly } from "../surfaceFailure";

const ThreadNotifications = lazySurface(async () => ({
  default: (await import("../../hooks/useThreadNotifications")).ThreadNotifications,
}), failedQuietly);
const MainWindowTargets = lazySurface(async () => ({
  default: (await import("../../hooks/useMainWindowTargets")).MainWindowTargets,
}), failedQuietly);
const CompletionSounds = lazySurface(async () => ({
  default: (await import("../../hooks/useCompletionSounds")).CompletionSounds,
}), failedQuietly);

export function BackgroundHosts({
  snapshot,
  settings,
  documentActive,
  activeConversationVisible,
  placement: { splitConversationIds, detachedConversationIds },
  mainWindowTargetActions,
  onActivate,
}: {
  snapshot: AppSnapshot | null;
  settings: AppSettings;
  documentActive: boolean;
  activeConversationVisible: boolean;
  placement: PanePlacement;
  mainWindowTargetActions: MainWindowTargetAppActions;
  onActivate: (conversation: Conversation, asMainChat: boolean) => void;
}): React.JSX.Element {
  const activation = useStableActions({
    activate: (conversation: Conversation) => onActivate(conversation, false),
    activateMainChat: (conversation: Conversation) => onActivate(conversation, true),
  });
  return (
    <Suspense fallback={null}>
      <ThreadNotifications
        snapshot={snapshot}
        documentActive={documentActive}
        activeConversationVisible={activeConversationVisible}
        splitConversationIds={splitConversationIds}
        enabled={settings.desktopNotifications}
        onlyInBackground={settings.notifyOnlyInBackground}
        onActivate={activation.activate}
      />
      <MainWindowTargets
        snapshot={snapshot}
        detachedConversationIds={detachedConversationIds}
        activateConversation={activation.activate}
        activateMainChat={activation.activateMainChat}
        actions={mainWindowTargetActions}
      />
      {settings.completionSound.enabled && <CompletionSounds snapshot={snapshot} settings={settings.completionSound} />}
    </Suspense>
  );
}
