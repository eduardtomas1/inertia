import type { SubagentTrace } from "@shared/contracts";
import { subagentReportedElapsedMs, subagentTokensLabel } from "../../utils/subagentDisclosure";
import { formatElapsed } from "../../utils/response-timeline/timing";

const BAR_STATUS_LABELS: Record<SubagentTrace["status"], string> = {
  queued: "Working",
  spawned: "Working",
  running: "Working",
  waiting: "Waiting",
  completed: "Completed",
  failed: "Failed",
  lost: "Failed",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
  unknown: "Idle",
};

function nativeAgentBarLabel(trace: Pick<SubagentTrace, "status" | "isLive">): string {
  if (trace.isLive && trace.status === "unknown") return "Working";
  return BAR_STATUS_LABELS[trace.status];
}

export function nativeAgentBarStatus(trace: SubagentTrace | null, now: number): string {
  if (!trace) return "Starting";
  const label = nativeAgentBarLabel(trace);
  if (!trace.isLive && trace.status !== "completed") return label;
  const elapsed = subagentReportedElapsedMs(trace, now);
  if (elapsed === null) return label;
  const shown = formatElapsed(Math.max(1_000, Math.floor(elapsed / 1_000) * 1_000));
  return trace.isLive ? `${label} ${shown}` : `${label} in ${shown}`;
}

export function nativeAgentUsageLabel(trace: SubagentTrace | null): string | null {
  if (!trace) return null;
  const tools = trace.toolUseCount;
  const parts = [subagentTokensLabel(trace), tools == null ? null : `${tools} ${tools === 1 ? "tool use" : "tool uses"}`];
  return parts.filter(Boolean).join(" · ") || null;
}

export function nativeAgentModelLabel(trace: Pick<SubagentTrace, "model"> | null): string {
  return trace?.model?.trim() || "Not reported";
}

export function nativeAgentEffortLabel(trace: Pick<SubagentTrace, "effort"> | null): string | null {
  const effort = trace?.effort;
  if (!effort) return null;
  return effort === "xhigh" ? "Extra high" : `${effort.charAt(0).toUpperCase()}${effort.slice(1)}`;
}

export function nativeAgentAnnouncement(trace: SubagentTrace | null): string {
  const model = nativeAgentModelLabel(trace);
  const effort = nativeAgentEffortLabel(trace);
  const description = effort ? `${model}, ${effort}` : model;
  return `${description} subagent: ${trace ? nativeAgentBarLabel(trace) : "Starting"}`;
}

export function nativeAgentParagraphs(text: string | null): string[] {
  if (!text) return [];
  return text.split(/\r?\n\s*\r?\n/u).map((part) => part.trim()).filter(Boolean);
}
