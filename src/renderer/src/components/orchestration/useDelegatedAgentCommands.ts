import { useCallback, useEffect, useRef, useState } from "react";
import { failureText, type DelegationCommand, type DelegationCommandRunner } from "./delegation-model";

export interface DelegatedAgentCommands {
  available: boolean;
  busy: string | null;
  error: string | null;
  clearError: () => void;
  perform: (key: string, command: DelegationCommand, refusal: string) => Promise<boolean>;
}

export function useDelegatedAgentCommands(run: DelegationCommandRunner | undefined): DelegatedAgentCommands {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const busyRef = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const perform = useCallback(async (key: string, command: DelegationCommand, refusal: string): Promise<boolean> => {
    if (!run || busyRef.current) return false;
    busyRef.current = key;
    setBusy(key);
    setError(null);
    try {
      const response = await run(key, command, { reportError: false });
      const delegation = command.type.startsWith("delegation.");
      if (response.type !== "request.result" || (delegation && !response.result.kind.startsWith("delegation."))) throw new Error(refusal);
      return true;
    } catch (failure) {
      if (mounted.current) setError(failureText(failure, refusal));
      return false;
    } finally {
      busyRef.current = null;
      if (mounted.current) setBusy(null);
    }
  }, [run]);
  const clearError = useCallback(() => setError(null), []);
  return { available: Boolean(run), busy, error, clearError, perform };
}
