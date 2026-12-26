import { useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import type { ConversationShell } from "@shared/contracts";

import { useProfileSwitchMotion } from "../../hooks/useProfileSwitchMotion";
import { cancelChatDrag } from "../../utils/chatDrag";
import { projectStatusRollups } from "../../utils/profileStatus";
import { profileShortcutLabel } from "../../utils/profileShortcuts";
import { listedThreadViews } from "../../utils/sidebarListing";
import type { SidebarThreadView } from "../../utils/sidebarModel";
import { parseStoredWorkScope, workScopeDirection } from "../../utils/workScope";
import { ProfileChipRow, ProfileLabelPill } from "./ProfileChipRow";
import { useSidebarProfiles } from "./SidebarProfiles";

export function useSidebarProfileRow({
  sidebarRef,
  scrollerRef,
  streamRef,
  shelfRef,
  shown,
  conversations,
  threadViews,
  now,
  motionEnabled,
  disabled,
  onSwitch,
}: {
  sidebarRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  streamRef: RefObject<HTMLElement | null>;
  shelfRef: RefObject<HTMLElement | null>;
  shown: boolean;
  conversations: readonly Pick<ConversationShell, "id">[];
  threadViews: ReadonlyMap<string, SidebarThreadView>;
  now: number;
  motionEnabled: boolean;
  disabled: boolean;
  onSwitch: () => void;
}): { pill: ReactNode; row: ReactNode } {
  const { platform, workScope, actions, confirmDelete } = useSidebarProfiles();
  const { resolved, scope, projects, profiles, order, select, step } = workScope;
  const rollups = useMemo(
    () => projectStatusRollups(listedThreadViews(conversations, threadViews), now),
    [conversations, now, threadViews],
  );
  useProfileSwitchMotion({
    sidebarRef,
    scrollerRef,
    streamRef,
    shelfRef,
    swipeEnabled: shown && platform === "darwin",
    motionEnabled,
    scopeKey: resolved ? scope.key : null,
    directionOf: (previousKey) => workScopeDirection(order, parseStoredWorkScope(previousKey), scope.selection),
    onStep: step,
  });
  const latestSwitch = useRef(onSwitch);
  useLayoutEffect(() => { latestSwitch.current = onSwitch; });
  useLayoutEffect(() => {
    cancelChatDrag();
    latestSwitch.current();
  }, [scope.key]);
  if (!shown) return { pill: null, row: null };
  return {
    pill: <ProfileLabelPill scope={scope} resolved={resolved} />,
    row: (
      <ProfileChipRow
        scope={scope}
        profiles={profiles}
        projects={projects}
        rollups={rollups}
        disabled={disabled}
        confirmDelete={confirmDelete}
        shortcutLabel={(index) => profileShortcutLabel(platform, { kind: "index", index })}
        actions={actions}
        onSelect={select}
      />
    ),
  };
}
