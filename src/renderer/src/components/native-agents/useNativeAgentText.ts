import { useEffect, useState } from "react";
import type { ServerEvent, SubagentTrace } from "@shared/contracts";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import type { NativeAgentRef } from "./native-agents-contract";

type NativeAgentText = Pick<SubagentTrace, "description" | "progress" | "result" | "usage" | "toolUseCount" | "durationMs">;

export function useNativeAgentText(
  agent: NativeAgentRef,
  trace: Pick<SubagentTrace, "id" | "turnId" | "sequence"> | null,
  full: boolean,
  request: (command: CommandWithoutId) => Promise<ServerEvent>,
): NativeAgentText | null {
  const [text, setText] = useState<{ key: string; value: NativeAgentText } | null>(null);
  const turnId = trace?.turnId ?? null;
  const sequence = trace?.sequence ?? null;
  const key = `${agent.ownerConversationId}:${agent.traceId}:${turnId ?? ""}:${sequence ?? ""}`;
  const needed = trace !== null && !full;
  useEffect(() => {
    if (!needed || turnId === null) return;
    let cancelled = false;
    void request({
      type: "observed-child.read",
      payload: { conversationId: agent.ownerConversationId, turnId },
    }).then((event) => {
      if (cancelled || event.type !== "request.result" || event.result.kind !== "observed-child.read") return;
      const child = event.result.children.find(({ id }) => id === agent.traceId);
      if (!child) return;
      setText({
        key,
        value: {
          description: child.description,
          progress: child.progress,
          result: child.result,
          usage: child.usage,
          toolUseCount: child.toolUseCount,
          durationMs: child.durationMs,
        },
      });
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [agent.ownerConversationId, agent.traceId, key, needed, request, turnId]);
  return needed && text?.key === key ? text.value : null;
}
