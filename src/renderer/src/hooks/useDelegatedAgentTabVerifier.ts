import { useEffect, useRef, useState } from "react";
import type { ServerEvent } from "@shared/contracts";

import type { DelegatedAgentTabShell } from "../components/delegated-agents/delegatedAgentTabs";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import { delegatedAgentSurfaceId, type RightPanelState } from "../utils/rightPanelSurfaces";

export function useDelegatedAgentTabVerifier({
  scope,
  parentConversationId,
  panel,
  isKnown,
  request,
  subscribe,
  online,
  drop,
}: {
  scope: string | null;
  parentConversationId: string | null;
  panel: RightPanelState;
  isKnown: (childConversationId: string) => boolean;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  subscribe?: ((listener: (event: ServerEvent) => void) => () => void) | undefined;
  online: boolean;
  drop: (childConversationId: string) => void;
}): ReadonlyMap<string, DelegatedAgentTabShell> {
  const [verified, setVerified] = useState<ReadonlyMap<string, DelegatedAgentTabShell>>(() => new Map());
  const [generation, setGeneration] = useState(0);
  const checked = useRef(new Map<string, string>());
  const stamps = useRef(new Map<string, number>());
  const visit = useRef<{ scope: string | null; count: number }>({ scope: null, count: 0 });
  const pending = useRef(new Set<string>());
  const latest = useRef({ scope, parentConversationId, isKnown, request, drop });
  latest.current = { scope, parentConversationId, isKnown, request, drop };
  useEffect(() => subscribe?.((event) => {
    if (event.type !== "conversation.detail.invalidated") return;
    const target = event.conversationId;
    stamps.current.set(target, (stamps.current.get(target) ?? 0) + 1);
    if (target !== latest.current.parentConversationId && !checked.current.has(target)) return;
    setGeneration((current) => current + 1);
  }), [subscribe]);
  useEffect(() => {
    if (scope === null) visit.current = { scope: null, count: visit.current.count };
    if (!online || scope === null) return;
    const requestScope = scope;
    if (visit.current.scope !== requestScope) visit.current = { scope: requestScope, count: visit.current.count + 1 };
    const visitCount = visit.current.count;
    const parentStamp = stamps.current.get(parentConversationId ?? "") ?? 0;
    for (const surface of panel.surfaces) {
      const childId = delegatedAgentSurfaceId(surface);
      if (!childId || latest.current.isKnown(childId)) continue;
      const checkKey = `${requestScope}#${visitCount}#${parentStamp}#${stamps.current.get(childId) ?? 0}`;
      if (checked.current.get(childId) === checkKey) continue;
      const pendingKey = `${checkKey}|${childId}`;
      if (pending.current.has(pendingKey)) continue;
      pending.current.add(pendingKey);
      void latest.current.request({
        type: "conversation.detail.load",
        payload: { conversationId: childId, subscribe: false },
      }).then((event) => {
        if (event.type !== "request.result" || event.result.kind !== "conversation.detail") throw new Error("Unexpected detail response.");
        pending.current.delete(pendingKey);
        const result = event.result;
        const current = latest.current.scope === requestScope;
        if (result.state === "ready") {
          const { id, title } = result.detail.conversation;
          if (current) checked.current.set(childId, checkKey);
          setVerified((known) => new Map(known).set(id, { id, title }));
        } else if (result.state === "deleted" || result.state === "missing") {
          setVerified((known) => {
            if (!known.has(childId)) return known;
            const next = new Map(known);
            next.delete(childId);
            return next;
          });
          if (!current) return;
          checked.current.set(childId, checkKey);
          latest.current.drop(childId);
        }
      }).catch(() => {
        pending.current.delete(pendingKey);
      });
    }
  }, [generation, online, panel.surfaces, parentConversationId, scope]);
  return verified;
}
