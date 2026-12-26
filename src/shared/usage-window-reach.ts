import { claudeModelScopeRelation, usageModelSlug } from "./claude-model-weekly-windows";

export type UsageWindowReach = "account" | "model" | "other-model" | "unconfirmed";

interface ReachWindow {
  id: string;
  label: string;
}

const CLAUDE_ACCOUNT_WINDOWS: ReadonlySet<string> = new Set(["claude:five_hour", "claude:seven_day"]);
const CLAUDE_MODEL_WINDOW = /^claude:(?:seven_day_(?:opus|sonnet|overage_included)$|model_scoped:)/u;
const SLOT_WINDOW = /^(.+):(?:primary|secondary)$/u;
const SLOT_LABEL = / · secondary$/u;
const MODEL_GROUP_WINDOW = /^antigravity:/u;

function namedModelReach(name: string, modelNames: readonly (string | null | undefined)[]): UsageWindowReach {
  const scope = usageModelSlug(name);
  if (!scope) return "unconfirmed";
  return modelNames.some((model) => model && usageModelSlug(model).includes(scope)) ? "model" : "unconfirmed";
}

export function usageWindowReach(
  window: ReachWindow,
  modelNames: readonly (string | null | undefined)[],
): UsageWindowReach {
  if (window.id.startsWith("claude:")) {
    if (CLAUDE_ACCOUNT_WINDOWS.has(window.id)) return "account";
    if (!CLAUDE_MODEL_WINDOW.test(window.id)) return "unconfirmed";
    const relation = claudeModelScopeRelation(window.label, modelNames);
    return relation === "applies" ? "model" : relation === "other-model" ? "other-model" : "unconfirmed";
  }
  const slot = SLOT_WINDOW.exec(window.id);
  if (slot) {
    return slot[1] === "codex" ? "account" : namedModelReach(window.label.replace(SLOT_LABEL, ""), modelNames);
  }
  if (MODEL_GROUP_WINDOW.test(window.id)) return namedModelReach(window.label.split(" · ")[0]!, modelNames);
  return "account";
}
