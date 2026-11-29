import { useEffect, useRef, useState } from "react";
import type { ServerEvent } from "@shared/contracts";

import type { DelegatedAgentTabShell } from "../components/delegated-agents/delegatedAgentTabs";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { delegatedAgentSurfaceId, type RightPanelState } from "../utils/rightPanelSurfaces";

export function useDelegatedAgentTabVerifier({
  scope,
  panel,
  isKnown,
  request,
  online,
  drop,
}: {
  scope: string | null;
  panel: RightPanelState;
  isKnown: (childConversationId: string) => boolean;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  online: boolean;
  drop: (childConversationId: string) => void;
}): ReadonlyMap<string, DelegatedAgentTabShell> {
  const [verified, setVerified] = useState<ReadonlyMap<string, DelegatedAgentTabShell>>(() => new Map());
  const requested = useRef(new Map<string, Set<string>>());
  const latest = useRef({ scope, isKnown, request, drop });
  latest.current = { scope, isKnown, request, drop };
  useEffect(() => {
    if (!online || scope === null) return;
    const requestScope = scope;
    const pending = requested.current.get(requestScope) ?? new Set<string>();
    requested.current.set(requestScope, pending);
    for (const surface of panel.surfaces) {
      const childId = delegatedAgentSurfaceId(surface);
      if (!childId || pending.has(childId) || verified.has(childId) || latest.current.isKnown(childId)) continue;
      pending.add(childId);
      void latest.current.request({
        type: "conversation.detail.load",
        payload: { conversationId: childId, subscribe: false },
      }).then((event) => {
        if (event.type !== "request.result" || event.result.kind !== "conversation.detail") throw new Error("Unexpected detail response.");
        const result = event.result;
        if (latest.current.scope !== requestScope) {
          pending.delete(childId);
          if (result.state === "ready") {
            const { id, title } = result.detail.conversation;
            setVerified((current) => new Map(current).set(id, { id, title }));
          }
          return;
        }
        if (result.state === "ready") {
          const { id, title } = result.detail.conversation;
          setVerified((current) => new Map(current).set(id, { id, title }));
        } else if (result.state === "deleted" || result.state === "missing") {
          latest.current.drop(childId);
        } else {
          pending.delete(childId);
        }
      }).catch(() => {
        pending.delete(childId);
      });
    }
  }, [online, panel.surfaces, scope, verified]);
  return verified;
}
