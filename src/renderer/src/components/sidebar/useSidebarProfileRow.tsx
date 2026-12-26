import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { useProfileSwitchMotion } from "../../hooks/useProfileSwitchMotion";
import { projectStatusRollups } from "../../utils/profileStatus";
import { profileShortcutLabel } from "../../utils/profileShortcuts";
import type { SidebarThreadView } from "../../utils/sidebarModel";
import { nestWatcherThreads } from "../../utils/watcherSidebar";
import { parseStoredWorkScope, workScopeDirection } from "../../utils/workScope";
import { ProfileChipRow, ProfileLabelPill } from "./ProfileChipRow";
import { useSidebarProfiles } from "./SidebarProfiles";

export function useSidebarProfileRow({
  sidebarRef,
  scrollerRef,
  streamRef,
  shown,
  threads,
  now,
  motionEnabled,
  disabled,
  onSwitch,
}: {
  sidebarRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
  streamRef: RefObject<HTMLElement | null>;
  shown: boolean;
  threads: readonly SidebarThreadView[];
  now: number;
  motionEnabled: boolean;
  disabled: boolean;
  onSwitch: () => void;
}): { pill: ReactNode; row: ReactNode; chooseProjects: (() => void) | undefined } {
  const [editingId, setEditingId] = useState<string | null>(null);
  const { platform, workScope, actions, confirmDelete } = useSidebarProfiles();
  const { resolved, scope, projects, profiles, order, select, step } = workScope;
  const rollups = useMemo(() => projectStatusRollups(threads, now), [now, threads]);
  useProfileSwitchMotion({
    sidebarRef,
    scrollerRef,
    streamRef,
    swipeEnabled: shown && platform === "darwin",
    motionEnabled,
    scopeKey: resolved ? scope.key : null,
    directionOf: (previousKey) => workScopeDirection(order, parseStoredWorkScope(previousKey), scope.selection),
    onStep: step,
  });
  const latestSwitch = useRef(onSwitch);
  useLayoutEffect(() => { latestSwitch.current = onSwitch; });
  useLayoutEffect(() => {
    latestSwitch.current();
  }, [scope.key]);
  if (!shown) return { pill: null, row: null, chooseProjects: undefined };
  const { profile } = scope;
  return {
    chooseProjects: profile && !disabled && editingId !== profile.id ? () => setEditingId(profile.id) : undefined,
    pill: <ProfileLabelPill scope={scope} resolved={resolved} />,
    row: (
      <ProfileChipRow
        scope={scope}
        profiles={profiles}
        projects={projects}
        rollups={rollups}
        disabled={disabled}
        confirmDelete={confirmDelete}
        editingId={editingId}
        shortcutLabel={(index) => profileShortcutLabel(platform, { kind: "index", index })}
        actions={actions}
        onSelect={select}
        onEditingChange={setEditingId}
      />
    ),
  };
}
