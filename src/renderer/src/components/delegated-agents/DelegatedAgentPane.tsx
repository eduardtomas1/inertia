import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from "react";
import { Archive, ArchiveRestore } from "lucide-react";

import { ChatWorkspace } from "../ChatWorkspace";
import { CheckoutBranchControlProvider } from "../CheckoutBranchControl";
import { ConversationDetailState } from "../ConversationDetailState";
import { LoadingMark } from "../ui";
import { takeDelegatedAgentComposerFocus } from "./delegatedAgentFocus";
import type { DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";
import { useDelegatedAgentScene } from "./useDelegatedAgentScene";
import "./DelegatedAgentPane.css";

const COMPOSER = 'textarea[aria-label="Message"]';

function ArchivedAgentBar({ onRestore }: { onRestore: () => Promise<unknown> }): JSX.Element {
  const [restoring, setRestoring] = useState(false);
  return (
    <div className="delegated-agent-read-only" role="status">
      <Archive size={14} aria-hidden="true" />
      <span>This agent's chat is archived. Its transcript is read-only.</span>
      <button
        type="button"
        className="secondary-button"
        disabled={restoring}
        onClick={() => {
          setRestoring(true);
          void onRestore().catch(() => undefined).finally(() => setRestoring(false));
        }}
      >
        <ArchiveRestore size={14} aria-hidden="true" />
        <span>{restoring ? "Restoring…" : "Restore chat"}</span>
      </button>
    </div>
  );
}

export function DelegatedAgentPane(props: DelegatedAgentPaneProps): JSX.Element {
  const host = useSyncExternalStore(props.host.subscribe, props.host.get);
  const scene = useDelegatedAgentScene(props, host);
  const paneRef = useRef<HTMLDivElement>(null);
  const ready = scene.chat !== null;
  useEffect(() => {
    if (!ready || !takeDelegatedAgentComposerFocus(props.childConversationId)) return;
    let attempts = 0;
    let frame = 0;
    const focus = (): void => {
      const editor = paneRef.current?.querySelector<HTMLTextAreaElement>(COMPOSER);
      if (editor) editor.focus({ preventScroll: true });
      else if (attempts++ < 30) frame = window.requestAnimationFrame(focus);
    };
    frame = window.requestAnimationFrame(focus);
    return () => window.cancelAnimationFrame(frame);
  }, [props.childConversationId, ready]);
  return (
    <div
      ref={paneRef}
      className="delegated-agent-pane"
      data-delegated-agent-pane={props.childConversationId}
    >
      {scene.detailState ? (
        <ConversationDetailState {...scene.detailState} embedded />
      ) : scene.chat ? (
        <CheckoutBranchControlProvider value={null}>
          <ChatWorkspace
            {...scene.chat}
            embedded
            readOnlyBar={scene.restoreArchived ? <ArchivedAgentBar onRestore={scene.restoreArchived} /> : undefined}
          />
        </CheckoutBranchControlProvider>
      ) : (
        <div className="workspace-tool-loading" aria-busy="true">
          <LoadingMark label="Loading agent" />
        </div>
      )}
    </div>
  );
}
