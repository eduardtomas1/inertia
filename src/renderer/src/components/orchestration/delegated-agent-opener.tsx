import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { resolveDelegatedAgentOpenTarget, useDelegatedAgentOpenTarget } from "./delegated-agent-open-target";
import type { DelegatedAgentOpenIntent, OpenDelegatedAgent } from "./delegated-agents-contract";

interface OpenerValue {
  openAgent: OpenDelegatedAgent;
  panelUnavailableReason: string | undefined;
}

const Opener = createContext<OpenerValue | null>(null);

export function DelegatedAgentOpenerProvider({ value, panelUnavailableReason, children }: {
  value: OpenDelegatedAgent | null | undefined;
  panelUnavailableReason?: string | undefined;
  children: ReactNode;
}) {
  const opener = useMemo(() => value ? { openAgent: value, panelUnavailableReason } : null, [panelUnavailableReason, value]);
  return <Opener.Provider value={opener}>{children}</Opener.Provider>;
}

export function useDelegatedAgentOpenerContext(): ((childConversationId: string, intent?: DelegatedAgentOpenIntent) => void) | null {
  const opener = useContext(Opener);
  const preference = useDelegatedAgentOpenTarget();
  const open = useCallback((childConversationId: string, intent: DelegatedAgentOpenIntent = "primary") => {
    if (!opener) return;
    const target = resolveDelegatedAgentOpenTarget(intent, preference);
    opener.openAgent(childConversationId, target === "panel" && opener.panelUnavailableReason ? "main" : target);
  }, [opener, preference]);
  return opener ? open : null;
}
