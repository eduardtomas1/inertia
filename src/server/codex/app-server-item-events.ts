import { commandExecutionLabel } from "./app-server-config";
import {
  codexDynamicToolLabel,
  codexMcpToolLabel,
  codexWebSearchActivity,
} from "./app-server-item-labels";
import { strictCodexProviderIdentifier } from "./app-server-subagents";
import { codexHookActivityPhase, codexItemActivityPhase } from "./app-server-status";
import { boundedText, stringValue, type JsonObject } from "./protocol";
import { completedReasoningSummary } from "./reasoning";
import {
  officialToolResultText,
  providerActivityDetailSections,
} from "../provider/activity-detail";
import { stableProviderActivityId } from "../provider/activity-lifecycle";
import type { CodexAppServerOptions } from "./types";
import type { CodexCommandOutput } from "./app-server-command-output";
import { CODEX_CONTEXT_COMPACTION_TITLE } from "../provider/context-compaction-activity";
import { plainObjectOrNull } from "../../shared/plain-object";

export type CodexItemActivity = {
  kind: "command" | "tool" | "system";
  label: string;
  commandShown?: boolean;
};

export interface CodexItemProjectionState {
  deltaItems: Set<string>;
  answerBoundaryItems: Set<string>;
  outputItems: Set<string>;
  commandOutput: CodexCommandOutput;
  reasoningDeltaItems: Set<string>;
  itemActivities: Map<string, CodexItemActivity>;
  completedPlanItemIds: Set<string>;
  maxTrackedActivities: number;
}

interface CodexItemProjectionHost {
  options: CodexAppServerOptions;
  appendResultText: (text: string) => void;
  setLastActivityId: (activityId: string) => void;
  handleSubagentItem: (
    item: JsonObject,
    phase: "started" | "completed",
    threadId: string | null,
  ) => boolean;
}

export function endCodexAnswerBeforeText(
  answerBoundaryItems: Set<string>,
  itemId: string | undefined,
  options: Pick<CodexAppServerOptions, "onTextBoundary">,
): void {
  if (
    answerBoundaryItems.size === 0
    || (itemId && answerBoundaryItems.has(itemId))
  ) return;
  answerBoundaryItems.clear();
  options.onTextBoundary?.();
}

export function handleCodexHook(
  host: Pick<CodexItemProjectionHost, "options">,
  method: "hook/started" | "hook/completed",
  params: JsonObject,
): void {
  const run = plainObjectOrNull(params.run);
  if (!run) return;
  const activityId = boundedText(run.id, 1_000);
  const eventName = boundedText(run.eventName, 120) ?? "lifecycle";
  const phase = codexHookActivityPhase(method, run.status);
  const entries = Array.isArray(run.entries)
    ? run.entries.slice(0, 100).flatMap((entry) =>
        boundedText(plainObjectOrNull(entry)?.text, 4_000) ?? [])
    : [];
  const detail = [boundedText(run.statusMessage, 4_000), ...entries]
    .filter(Boolean)
    .join("\n");
  host.options.onActivity?.("tool", phase, `Hook · ${eventName}`, {
    ...(activityId ? { activityId } : {}),
    ...(detail ? { detail } : {}),
  });
}

export function handleCodexItem(
  host: CodexItemProjectionHost,
  state: CodexItemProjectionState,
  method: "item/started" | "item/completed",
  params: JsonObject,
): void {
  const item = plainObjectOrNull(params.item);
  const activityId = boundedText(item?.id, 1_000);
  if (activityId) host.setLastActivityId(activityId);
  if (item && host.handleSubagentItem(
    item,
    method === "item/started" ? "started" : "completed",
    strictCodexProviderIdentifier(params.threadId),
  )) return;
  const itemType = stringValue(item?.type);
  if (!item) return;
  const phase = codexItemActivityPhase(method, item.status);
  if (itemType === "reasoning") {
    host.options.onActivity?.(
      "reasoning",
      phase,
      "Thinking",
      activityId ? { activityId } : undefined,
    );
    if (method === "item/completed") {
      let summary = completedReasoningSummary(item, state.reasoningDeltaItems);
      const itemId = boundedText(item.id, 512);
      if (
        !summary
        && (!itemId || !state.reasoningDeltaItems.has(itemId))
        && Array.isArray(item.summary)
      ) {
        summary = boundedText(
          item.summary.filter((part): part is string =>
            typeof part === "string").join("\n"),
          128_000,
        );
      }
      if (summary) host.options.onReasoning?.(summary);
      if (itemId) state.reasoningDeltaItems.delete(itemId);
    }
  } else if (itemType === "commandExecution") {
    const command = item.command ?? item.cmd;
    const output = item.aggregatedOutput ?? item.output
      ?? [item.stdout, item.stderr];
    const label = commandExecutionLabel(item);
    const started = activityId ? state.itemActivities.get(activityId) : undefined;
    const repeatOutput = completeStreamedOutput(
      host,
      state,
      method,
      activityId,
      "command",
      label,
      officialToolResultText(output),
    );
    const detail = providerActivityDetailSections({
      ...(started?.commandShown ? {} : { command }),
      ...(method === "item/completed" && repeatOutput ? { output } : {}),
    });
    if (method === "item/started") {
      rememberItemActivity(state, activityId, {
        kind: "command",
        label,
        commandShown: detail !== null,
      });
    }
    emitItemActivity(host, "command", phase, label, activityId, detail);
    deleteCompletedActivity(state, method, activityId);
  } else if (itemType === "fileChange") {
    completeStreamedOutput(host, state, method, activityId, "tool", "File change", null);
    if (method === "item/started") {
      rememberItemActivity(state, activityId, {
        kind: "tool",
        label: "File change",
      });
    }
    emitItemActivity(
      host,
      "tool",
      phase,
      "File change",
      activityId,
      fileChangeDetail(item),
    );
    deleteCompletedActivity(state, method, activityId);
  } else if (itemType === "agentMessage" && method === "item/completed") {
    const itemId = boundedText(item.id, 512);
    const text = stringValue(item.text);
    if (text && (!itemId || !state.deltaItems.has(itemId))) {
      endCodexAnswerBeforeText(state.answerBoundaryItems, itemId, host.options);
      host.appendResultText(text);
      host.options.onText?.(text);
    }
    if (itemId) state.deltaItems.delete(itemId);
    if (
      itemId
      && state.answerBoundaryItems.delete(itemId)
      && state.answerBoundaryItems.size === 0
    ) host.options.onTextBoundary?.();
  } else if (itemType === "plan" && method === "item/completed") {
    const text = boundedText(item.text, 128_000);
    if (text) host.options.onPlanItem?.(text);
    if (
      activityId
      && state.completedPlanItemIds.size < state.maxTrackedActivities
    ) {
      state.completedPlanItemIds.add(activityId);
    }
    host.options.onActivity?.(
      "turn",
      phase,
      "Plan completed",
      activityId
        ? { activityId: stableProviderActivityId("codex-plan", activityId) }
        : undefined,
    );
  } else if (itemType === "mcpToolCall") {
    const label = codexMcpToolLabel(item);
    if (method === "item/started") {
      rememberItemActivity(state, activityId, { kind: "tool", label });
    }
    const result = plainObjectOrNull(item.result);
    const error = plainObjectOrNull(item.error);
    const detail = providerActivityDetailSections({
      output: result?.content,
      error: error?.message,
    });
    emitItemActivity(host, "tool", phase, label, activityId, detail);
    deleteCompletedActivity(state, method, activityId);
  } else if (itemType === "dynamicToolCall") {
    const label = codexDynamicToolLabel(item);
    if (method === "item/started") {
      rememberItemActivity(state, activityId, { kind: "tool", label });
    }
    const output = codexItemTextContent(item.contentItems);
    emitItemActivity(
      host,
      "tool",
      phase,
      label,
      activityId,
      output ? providerActivityDetailSections({ output }) ?? undefined : undefined,
    );
    deleteCompletedActivity(state, method, activityId);
  } else if (itemType === "webSearch") {
    const search = codexWebSearchActivity(item);
    emitItemActivity(
      host,
      "tool",
      phase,
      search.label,
      activityId,
      search.detail,
    );
  } else if (itemType === "imageView") {
    const path = boundedText(item.path, 4_000);
    emitItemActivity(
      host,
      "tool",
      phase,
      "View image",
      activityId,
      path ? `Path:\n${path}` : undefined,
    );
  } else if (itemType === "imageGeneration") {
    emitItemActivity(host, "tool", phase, "Generate image", activityId);
  } else if (itemType === "contextCompaction") {
    emitItemActivity(host, "system", phase, CODEX_CONTEXT_COMPACTION_TITLE, activityId);
  } else if (itemType === "enteredReviewMode") {
    host.options.onActivity?.("system", "info", "Entered review mode");
  } else if (itemType === "exitedReviewMode") {
    host.options.onActivity?.("system", "info", "Exited review mode");
  } else {
    deleteCompletedActivity(state, method, activityId);
  }
}

function rememberItemActivity(
  state: CodexItemProjectionState,
  activityId: string | null | undefined,
  activity: CodexItemActivity,
): void {
  if (!activityId || state.itemActivities.has(activityId)) return;
  if (state.itemActivities.size >= state.maxTrackedActivities) return;
  state.itemActivities.set(activityId, activity);
}

function completeStreamedOutput(
  host: Pick<CodexItemProjectionHost, "options">,
  state: CodexItemProjectionState,
  method: "item/started" | "item/completed",
  activityId: string | null | undefined,
  kind: CodexItemActivity["kind"],
  label: string,
  output: string | null,
): boolean {
  if (method !== "item/completed") return false;
  const completed = activityId
    ? state.commandOutput.complete(activityId, output)
    : null;
  if (!completed) return true;
  if (completed.delta) {
    host.options.onActivity?.(kind, "started", label, {
      activityId: activityId!,
      outputDelta: completed.delta,
    });
  }
  return completed.repeatOutput;
}

function deleteCompletedActivity(
  state: CodexItemProjectionState,
  method: "item/started" | "item/completed",
  activityId: string | null | undefined,
): void {
  if (method === "item/completed" && activityId) {
    state.itemActivities.delete(activityId);
    state.outputItems.delete(activityId);
  }
}

function emitItemActivity(
  host: Pick<CodexItemProjectionHost, "options">,
  kind: CodexItemActivity["kind"],
  phase: "started" | "completed" | "failed" | "info",
  label: string,
  activityId?: string | null,
  detail?: string | null,
): void {
  host.options.onActivity?.(kind, phase, label, {
    ...(activityId ? { activityId } : {}),
    ...(detail ? { detail } : {}),
  });
}

function codexItemTextContent(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const text = value.flatMap((entry) => {
    const content = plainObjectOrNull(entry);
    if (
      (content?.type === "text" || content?.type === "inputText")
      && typeof content.text === "string"
    ) return content.text;
    return [];
  }).join("\n");
  return boundedText(text, 32_000);
}

function fileChangeDetail(item: JsonObject): string | undefined {
  if (!Array.isArray(item.changes)) return undefined;
  const changes = item.changes.slice(0, 100).flatMap((entry) => {
    const change = plainObjectOrNull(entry);
    const path = boundedText(change?.path, 2_000);
    if (!path) return [];
    const kind = boundedText(change?.kind, 80);
    return `${kind ? `${kind}: ` : ""}${path}`;
  });
  return changes.length > 0 ? `Files:\n${changes.join("\n")}` : undefined;
}
