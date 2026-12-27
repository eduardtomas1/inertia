import type { ProjectAppearancePatch, ProjectPreferences } from "./project-preferences";

export function defaultProjectPreferences(): ProjectPreferences {
  return { workspace: null, defaultAccessMode: null, autoPull: false, browserAccess: null, cadAccess: null, icon: null, actions: [], claudeMaxBudgetUsd: null, color: null, colorEmphasis: "icon", pinned: false };
}

export function applyProjectAppearance(preferences: ProjectPreferences | undefined, appearance: ProjectAppearancePatch): ProjectPreferences {
  return { ...(preferences ?? defaultProjectPreferences()), ...appearance };
}
