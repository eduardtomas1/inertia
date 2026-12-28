import { useEffect, useEffectEvent } from "react";
import type { DictationState } from "@shared/dictation";

export function useDictationStatus(
  enabled: boolean,
  onState: (state: DictationState) => void,
  onError?: (error: string) => void,
): void {
  const receive = useEffectEvent((state: DictationState) => { if (enabled) onState(state); });
  const fail = useEffectEvent((message: string) => { if (enabled) onError?.(message); });
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: number | undefined;
    const refresh = async (): Promise<void> => {
      try {
        const reply = await window.inertia!.dictation({ type: "status" });
        if (disposed) return;
        if (reply.type === "state") {
          receive(reply.state);
          timer = window.setTimeout(() => void refresh(), 300);
        } else if (reply.type === "error") fail(reply.message);
      } catch {
        if (!disposed) fail("Could not check installed models.");
      }
    };
    void refresh();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [enabled]);
}
