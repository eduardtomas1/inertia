import { useCallback, useId, useSyncExternalStore } from "react";
import { DICTATION_MODELS, type DictationReply } from "@shared/dictation";
import { useDictationStatus } from "./useDictationStatus";

interface Download {
  id: string;
  owner: string;
  received: number;
}

type Complete = (reply: DictationReply) => void;

const panes = new Map<string, { notify: () => void; complete: Complete }>();
let pending: Download | null = null;
const snapshot = () => pending;

function publish(next: Download | null): void {
  pending = next;
  for (const pane of panes.values()) pane.notify();
}

export function useDictationDownload(complete: Complete) {
  const pane = useId();
  const subscribe = useCallback((notify: () => void) => {
    panes.set(pane, { notify, complete });
    if (pending && !panes.has(pending.owner)) publish({ ...pending, owner: pane });
    return () => {
      panes.delete(pane);
      const next = panes.keys().next().value;
      if (next && pending?.owner === pane) publish({ ...pending, owner: next });
    };
  }, [pane, complete]);
  const download = useSyncExternalStore(subscribe, snapshot);
  useDictationStatus(download?.owner === pane, ({ downloading }) => {
    if (downloading && pending && pending.id === download?.id && pending.received !== downloading.received) {
      publish({ ...pending, received: downloading.received });
    }
  });

  const install = async (id: string): Promise<void> => {
    if (pending) return;
    publish({ id, owner: pane, received: 0 });
    const result = await window.inertia!.dictation({ type: "download", id, model: DICTATION_MODELS[0].id })
      .catch((): DictationReply => ({ type: "error", message: "The model could not be downloaded. Check your connection and try again." }));
    const current = snapshot();
    if (current?.id !== id) return;
    const owner = panes.get(current.owner);
    publish(null);
    owner?.complete(result);
  };

  const cancel = (): void => {
    if (!download || pending?.id !== download.id) return;
    publish(null);
    void window.inertia!.dictation({ type: "cancel", id: download.id }).catch(() => undefined);
  };
  return { download, install, cancel };
}
