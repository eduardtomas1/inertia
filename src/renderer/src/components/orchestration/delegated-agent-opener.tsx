import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { resolveDelegatedAgentOpenTarget, useDelegatedAgentOpenTarget } from "./delegated-agent-open-target";
import type { DelegatedAgentOpenIntent, OpenDelegatedAgent } from "./delegated-agents-contract";
import type { OpenNativeAgent } from "../native-agents/native-agents-contract";

interface OpenerValue {
  openAgent: OpenDelegatedAgent | null;
  openNativeAgent: OpenNativeAgent | null;
  panelUnavailableReason: string | undefined;
}

const Opener = createContext<OpenerValue | null>(null);

export function DelegatedAgentOpenerProvider({ value, openNativeAgent, panelUnavailableReason, children }: {
  value: OpenDelegatedAgent | null | undefined;
  openNativeAgent?: OpenNativeAgent | null | undefined;
  panelUnavailableReason?: string | undefined;
  children: ReactNode;
}) {
  const opener = useMemo(() => value || openNativeAgent
    ? { openAgent: value ?? null, openNativeAgent: openNativeAgent ?? null, panelUnavailableReason }
    : null, [openNativeAgent, panelUnavailableReason, value]);
  return <Opener.Provider value={opener}>{children}</Opener.Provider>;
}

export function useDelegatedAgentOpenerContext(): ((childConversationId: string, intent?: DelegatedAgentOpenIntent) => void) | null {
  const opener = useContext(Opener);
  const preference = useDelegatedAgentOpenTarget();
  const open = useCallback((childConversationId: string, intent: DelegatedAgentOpenIntent = "primary") => {
    if (!opener?.openAgent) return;
    const target = resolveDelegatedAgentOpenTarget(intent, preference);
    opener.openAgent(childConversationId, target === "panel" && opener.panelUnavailableReason ? "main" : target);
  }, [opener, preference]);
  return opener?.openAgent ? open : null;
}

export function useNativeAgentOpenerContext(): OpenNativeAgent | null {
  return useContext(Opener)?.openNativeAgent ?? null;
}
