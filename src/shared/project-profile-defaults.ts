import { PROJECT_COLOR_NAMES, type ProjectColorName } from "./project-colors";

export const MAX_PROJECT_PROFILES = 24;
export const MAX_PROJECT_PROFILE_NAME_CHARS = 40;
export const MAX_PROJECT_PROFILE_PROJECTS = 500;

export function nextProjectProfileName(profiles: readonly { name: string }[]): string {
  const taken = new Set(profiles.map(({ name }) => name.trim().toLocaleLowerCase("en")));
  for (let ordinal = 1; ; ordinal += 1) {
    const candidate = `Profile ${ordinal}`;
    if (!taken.has(candidate.toLocaleLowerCase("en"))) return candidate;
  }
}

export function nextProjectProfileColor(
  profiles: readonly { color: ProjectColorName }[],
): ProjectColorName {
  const uses = new Map<ProjectColorName, number>(PROJECT_COLOR_NAMES.map((name) => [name, 0]));
  for (const { color } of profiles) uses.set(color, (uses.get(color) ?? 0) + 1);
  const fewest = Math.min(...uses.values());
  return PROJECT_COLOR_NAMES.find((name) => uses.get(name) === fewest) ?? PROJECT_COLOR_NAMES[0];
}

export function projectProfileInitial(name: string): string {
  const glyph = Array.from(name.normalize("NFKC").trim())[0];
  if (!glyph) return "?";
  return Array.from(glyph.toLocaleUpperCase())[0] ?? glyph;
}
