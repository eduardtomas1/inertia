import type { ProjectProfile } from "@shared/project-profiles";

import type { PaletteWorkspaceCommand } from "./paletteWorkspaceCommands";
import { profileShortcutLabel } from "./profileShortcuts";
import {
  ALL_PROJECTS_LABEL,
  workScopeKey,
  type WorkScope,
  type WorkScopeSelection,
} from "./workScope";

export function profilePaletteCommands(input: {
  platform: string;
  scope: WorkScope;
  profiles: readonly ProjectProfile[];
  order: readonly WorkScopeSelection[];
  select: (selection: WorkScopeSelection) => void;
  step: (step: 1 | -1) => boolean;
}): PaletteWorkspaceCommand[] {
  const { platform, scope, profiles, order, select, step } = input;
  if (profiles.length === 0 && scope.selection.kind === "all") return [];
  const names = new Map(profiles.map(({ id, name }) => [id, name]));
  const base = { group: "Profiles" as const, icon: { kind: "profile" as const }, keywords: "profile scope projects switch" };
  return [
    ...(order.length > 1 ? [
      { ...base, id: "profile:next", label: "Next profile", shortcut: profileShortcutLabel(platform, { kind: "step", step: 1 }), run: () => { step(1); } },
      { ...base, id: "profile:previous", label: "Previous profile", shortcut: profileShortcutLabel(platform, { kind: "step", step: -1 }), run: () => { step(-1); } },
    ] : []),
    ...order.flatMap((selection, index): PaletteWorkspaceCommand[] => {
      if (selection.kind === "project" || workScopeKey(selection) === scope.key) return [];
      const name = selection.kind === "profile" ? names.get(selection.profileId) : undefined;
      return [{
        ...base,
        id: `profile:show:${workScopeKey(selection)}`,
        label: name ? `Switch to ${name}` : `Show ${ALL_PROJECTS_LABEL.toLocaleLowerCase()}`,
        shortcut: profileShortcutLabel(platform, { kind: "index", index }),
        run: () => select(selection),
      }];
    }),
  ];
}
