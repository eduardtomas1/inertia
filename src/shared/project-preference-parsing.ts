import { defaultProjectPreferences } from "./project-preference-defaults";
import { projectPreferencesSchema, recoverableFields, type ProjectPreferences } from "./project-preferences";

/** Corrupt or older preferences must never block opening a project. */
export function parseProjectPreferences(value: unknown): ProjectPreferences {
  try {
    if (typeof value === "string" && value.length > 192 * 1024) return defaultProjectPreferences();
    const input = typeof value === "string" ? JSON.parse(value) : value;
    const result = projectPreferencesSchema.safeParse(input);
    if (result.success) return result.data;
    if (!input || typeof input !== "object" || Array.isArray(input)) return defaultProjectPreferences();
    const salvaged = projectPreferencesSchema.safeParse(Object.fromEntries(Object.entries(input as Record<string, unknown>)
      .filter(([key, field]) => !(key in recoverableFields) || recoverableFields[key as keyof typeof recoverableFields].safeParse(field).success)));
    return salvaged.success ? salvaged.data : defaultProjectPreferences();
  } catch { return defaultProjectPreferences(); }
}
