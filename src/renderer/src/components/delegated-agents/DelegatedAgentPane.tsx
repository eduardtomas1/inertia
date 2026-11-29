import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from "react";
import { Archive, ArchiveRestore } from "lucide-react";

import { ChatWorkspace } from "../ChatWorkspace";
import { CheckoutBranchControlProvider } from "../CheckoutBranchControl";
import { ConversationDetailState } from "../ConversationDetailState";
import { LoadingMark } from "../ui";
import {
  delegatedAgentFocusHost,
  focusMovedSinceRequest,
  hasDelegatedAgentComposerFocus,
  retireDelegatedAgentComposerFocus,
  subscribeDelegatedAgentComposerFocus,
  takeDelegatedAgentComposerFocus,
} from "./delegatedAgentFocus";
import type { DelegatedAgentPaneProps } from "./delegatedAgentPaneTypes";
import { useDelegatedAgentScene } from "./useDelegatedAgentScene";
import "./DelegatedAgentPane.css";

const FOCUS_TARGET = 'textarea[aria-label="Message"], .delegated-agent-read-only button';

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
  const { childConversationId } = props;
  const focusHost = delegatedAgentFocusHost(props.paneOwner, props.parentConversationId);
  const visibleRef = useRef(host.visible);
  visibleRef.current = host.visible;
  const { dropDelegatedAgent } = host;
  const gone = scene.gone;
  useEffect(() => {
    if (gone) dropDelegatedAgent(childConversationId);
  }, [childConversationId, dropDelegatedAgent, gone]);
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    const focusComposer = (): void => {
      let attempts = 0;
      window.cancelAnimationFrame(frame);
      const focus = (): void => {
        if (!hasDelegatedAgentComposerFocus(childConversationId, focusHost)) return;
        if (!visibleRef.current || focusMovedSinceRequest(paneRef.current)) {
          retireDelegatedAgentComposerFocus(focusHost, null);
          return;
        }
        const target = paneRef.current?.querySelector<HTMLElement>(FOCUS_TARGET);
        if (target) {
          if (takeDelegatedAgentComposerFocus(childConversationId, focusHost)) target.focus({ preventScroll: true });
        } else if (attempts++ < 30) frame = window.requestAnimationFrame(focus);
      };
      frame = window.requestAnimationFrame(focus);
    };
    if (hasDelegatedAgentComposerFocus(childConversationId, focusHost)) focusComposer();
    const unsubscribe = subscribeDelegatedAgentComposerFocus((requested) => {
      if (requested === childConversationId && hasDelegatedAgentComposerFocus(childConversationId, focusHost)) focusComposer();
    });
    return () => {
      unsubscribe();
      window.cancelAnimationFrame(frame);
    };
  }, [childConversationId, focusHost, ready]);
  return (
    <div
      ref={paneRef}
      className="delegated-agent-pane"
      data-delegated-agent-pane={props.childConversationId}
      data-pane-host={focusHost}
    >
      {scene.detailState ? (
        <ConversationDetailState {...scene.detailState} embedded />
      ) : scene.chat ? (
        <CheckoutBranchControlProvider value={null}>
          <ChatWorkspace
            {...scene.chat}
            embedded
            sidePanel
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
