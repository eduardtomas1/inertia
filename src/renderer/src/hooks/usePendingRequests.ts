import { useMemo, useSyncExternalStore } from "react";

import type { PendingInteractionSource } from "../utils/pendingInteractionStore";

type PendingKind = "approvals" | "inputs" | "secrets";
type PendingRequest<Kind extends PendingKind> = ReturnType<PendingInteractionSource[Kind]>[number];

const NONE: never[] = [];

function sameItems<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

export function usePendingRequests<Kind extends PendingKind>(
  source: PendingInteractionSource,
  kind: Kind,
  conversationIds: readonly string[],
): PendingRequest<Kind>[] {
  const read = useMemo(() => {
    let selected: PendingRequest<Kind>[] = NONE;
    return (): PendingRequest<Kind>[] => {
      const next = (source[kind]() as PendingRequest<Kind>[])
        .filter(({ conversationId }) => conversationIds.includes(conversationId));
      if (!sameItems(selected, next)) selected = next;
      return selected;
    };
  }, [conversationIds, kind, source]);
  return useSyncExternalStore(source.subscribe, read);
}
