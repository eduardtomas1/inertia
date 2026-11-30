import type { JSX } from "react";

import { DelegatedAgentsLineage } from "../orchestration/DelegatedAgentsLineage";
import type { ChatDetailsSource } from "../workspace-header/details/chatDetailsTypes";
import "../workspace-header/details/ChatDetailsCard.css";
import "./DelegatedLineageSection.css";

export default function DelegatedLineageSection({ conversationId, source }: {
  conversationId: string;
  source: ChatDetailsSource;
}): JSX.Element {
  return (
    <div className="delegated-lineage-inline" data-delegated-lineage={conversationId}>
      <DelegatedAgentsLineage
        conversationId={conversationId}
        conversations={source.conversations}
        openAgent={source.openAgent}
        delegation={source.delegation}
        run={source.run}
        panelUnavailableReason={source.panelUnavailableReason}
        allowedCommands={source.allowedDelegationCommands}
        archivedChildren={source.archivedChildren}
        nativeAgents={source.nativeAgents}
        openNativeAgent={source.openNativeAgent}
        showParent={false}
      />
    </div>
  );
}
