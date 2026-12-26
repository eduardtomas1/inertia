import { MAX_AGENT_PLAN_STEPS } from "../../shared/agent-plan";
import { boundedText, stringValue, type JsonObject } from "./protocol";
import type { AgentPlanStep } from "../provider/interactions";
import { plainObjectOrNull } from "../../shared/plain-object";

interface ParsedCodexPlan {
  explanation: string | null;
  steps: AgentPlanStep[];
}

export function parseCodexPlan(params: JsonObject): ParsedCodexPlan {
  const steps: AgentPlanStep[] = [];
  if (Array.isArray(params.plan)) {
    for (const value of params.plan.slice(0, MAX_AGENT_PLAN_STEPS)) {
      const planStep = plainObjectOrNull(value);
      const step = boundedText(planStep?.step, 1_000);
      const status = stringValue(planStep?.status);
      if (!step || (status !== "pending" && status !== "inProgress" && status !== "completed")) continue;
      steps.push({ step, status });
    }
  }
  return { explanation: boundedText(params.explanation, 4_000) ?? null, steps };
}
