export const CLAUDE_MODEL_WEEKLY_LIMIT_ID = "claude:seven_day_overage_included";
export const CLAUDE_MODEL_SCOPED_ID_PREFIX = "claude:model_scoped:";
export const CLAUDE_MODEL_WEEKLY_PREFIX = "Weekly · ";

const UNNAMED_MODEL = /^model(?:-\d+)?$/u;
const CLAUDE_FAMILIES = ["fable", "opus", "sonnet", "haiku"];

export type ClaudeModelWeeklyRelation = "applies" | "other-model" | "unknown";

export function usageModelSlug(name: string): string {
  return name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-").replaceAll(/^-|-$/gu, "");
}

function isModelWeeklyWindow(id: string): boolean {
  return id === CLAUDE_MODEL_WEEKLY_LIMIT_ID || id.startsWith(CLAUDE_MODEL_SCOPED_ID_PREFIX);
}

function modelWeeklyScope(label: string): string | null {
  if (!label.startsWith(CLAUDE_MODEL_WEEKLY_PREFIX)) return null;
  const scope = usageModelSlug(label.slice(CLAUDE_MODEL_WEEKLY_PREFIX.length));
  return scope && !UNNAMED_MODEL.test(scope) ? scope : null;
}

export function claudeModelScopeRelation(
  label: string,
  modelNames: readonly (string | null | undefined)[],
): ClaudeModelWeeklyRelation {
  const scope = modelWeeklyScope(label);
  const names = modelNames.flatMap((name) => name ? [usageModelSlug(name)] : []);
  const families = CLAUDE_FAMILIES.filter((family) => names.some((name) => name.split("-").includes(family)));
  const scopeFamily = scope ? CLAUDE_FAMILIES.find((family) => scope.split("-").includes(family)) : undefined;
  if (scope && names.some((name) => name.includes(scope))) return "applies";
  if (!scopeFamily || families.length === 0) return "unknown";
  return families.includes(scopeFamily) ? "applies" : "other-model";
}

export function claudeModelWeeklyRelation(
  window: { id: string; label: string },
  modelNames: readonly (string | null | undefined)[],
): ClaudeModelWeeklyRelation | null {
  return isModelWeeklyWindow(window.id) ? claudeModelScopeRelation(window.label, modelNames) : null;
}
