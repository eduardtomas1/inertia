import { MessagesSquare } from "lucide-react";
import type { AgentInputRequest } from "@shared/contracts";

import type { ConversationContextSourceOption } from "../conversation-context/types";
import { StatusAction, StatusItem } from "../status-surface/StatusSurface";

const NO_CONTEXT_SOURCES: readonly ConversationContextSourceOption[] = [];

interface DetachedContextRequests {
  inputRequests: AgentInputRequest[];
  contextSources: readonly ConversationContextSourceOption[];
  mainWindowReviewPending: boolean;
}

export function detachedContextRequests(
  pendingInputs: AgentInputRequest[],
): DetachedContextRequests {
  const contextSources: ConversationContextSourceOption[] = [];
  const inputRequests = pendingInputs.filter((request) => {
    const context = request.conversationContextRequest;
    if (!context) return true;
    const source = context.requestedSource;
    if (
      !source
      || context.requestedSourceConversationId === null
      || source.conversationId !== context.requestedSourceConversationId
    ) return false;
    if (!contextSources.some(({ conversationId }) => conversationId === source.conversationId)) {
      contextSources.push({
        conversationId: source.conversationId,
        conversationTitle: source.conversationTitle,
        projectName: source.projectName,
        workspaceLabel: source.workspaceLabel,
        targetWorkspaceLabel: source.targetWorkspaceLabel,
        workspaceRelation: source.workspaceRelation,
        archived: false,
      });
    }
    return true;
  });
  const mainWindowReviewPending = inputRequests.length !== pendingInputs.length;
  return {
    inputRequests: mainWindowReviewPending ? inputRequests : pendingInputs,
    contextSources: contextSources.length > 0 ? contextSources : NO_CONTEXT_SOURCES,
    mainWindowReviewPending,
  };
}

export function DetachedContextHandoffStatus({
  onReturnToMain,
}: {
  onReturnToMain: () => void;
}): React.JSX.Element {
  return (
    <StatusItem
      id="detached-context-handoff"
      kind="question"
      tone="attention"
      icon={<MessagesSquare size={16} />}
      title="Agent requested chat context"
      detail="Review this request in the main window."
      attributes={{ "data-detached-context-handoff": "" }}
      actions={<StatusAction emphasis="primary" onClick={onReturnToMain}>Return to main</StatusAction>}
    >
      <p className="status-panel-text">Review this request in the main window.</p>
    </StatusItem>
  );
}
