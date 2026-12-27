import type { WorkScopeController } from "../hooks/useWorkScope";
import type { PaletteWorkspaceCommand } from "./paletteWorkspaceCommands";
import { profileShortcutLabel } from "./profileShortcuts";
import { ALL_PROJECTS_LABEL, workScopeKey } from "./workScope";

export function profilePaletteCommands(
  platform: string,
  { scope, profiles, order, select, step }: Pick<WorkScopeController, "scope" | "profiles" | "order" | "select" | "step">,
): PaletteWorkspaceCommand[] {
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
