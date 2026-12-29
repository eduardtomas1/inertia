import { useEffect, useEffectEvent } from "react";
import type { DictationState } from "@shared/dictation";

export function useDictationStatus(
  enabled: boolean,
  onState: (state: DictationState) => void,
  onError?: (error: string) => void,
  polling = enabled,
): void {
  const receive = useEffectEvent((state: DictationState) => { if (enabled) onState(state); });
  const fail = useEffectEvent((message: string) => { if (enabled) onError?.(message); });
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let checking = false;
    let timer: number | undefined;
    const refresh = async (): Promise<void> => {
      if (checking) return;
      checking = true;
      window.clearTimeout(timer);
      try {
        const reply = await window.inertia!.dictation({ type: "status" });
        if (disposed) return;
        if (reply.type === "state") {
          receive(reply.state);
          if (polling) timer = window.setTimeout(() => void refresh(), 300);
        } else if (reply.type === "error") fail(reply.message);
      } catch {
        if (!disposed) fail("Could not check installed models.");
      } finally {
        checking = false;
      }
    };
    const refreshOnFocus = (): void => { void refresh(); };
    void refresh();
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      disposed = true;
      window.removeEventListener("focus", refreshOnFocus);
      window.clearTimeout(timer);
    };
  }, [enabled, polling]);
}
