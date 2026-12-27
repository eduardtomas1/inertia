import { useMemo } from "react";
import { Lock, MessageCircleQuestion, ShieldAlert } from "lucide-react";
import type { AgentApprovalRequest, AgentInputQuestion, AgentInputRequest } from "@shared/contracts";
import { inputRequestTitle } from "../../utils/agentInput";
import {
  SECRET_REQUEST_LABEL,
  SECRET_REQUEST_READ_ONLY,
  secretStatusId,
  type SecretRequestMessage,
} from "../../utils/response-timeline/secretRequests";
import { questionStatusId } from "../../utils/response-timeline/questionStatus";
import { approvalSubject, approvalWaitingText, oneLine, secretWaitingText } from "../../utils/waitingRequests";
import { childAgentApprovals } from "../orchestration/child-agent-approvals";
import { useDelegationSurface } from "../orchestration/delegation-surface";
import { approvalStatusId } from "./approvalPresentation";
import type { StatusItemProps } from "./StatusSurface";

export const QUESTION_WAITING = "Question waiting";
const SECRET_WAITING = "Secret waiting";

export type RequestSummary = Pick<StatusItemProps, "id" | "kind" | "tone" | "icon" | "title" | "detail" | "announcement" | "defaultExpanded" | "attributes">;

export interface ApprovalEntry {
  key: string;
  request: AgentApprovalRequest;
  source: string | null;
}

export function useApprovalEntries(
  approvals: readonly AgentApprovalRequest[],
  conversationId: string,
): ApprovalEntry[] {
  const delegation = useDelegationSurface()?.delegation;
  return useMemo(() => {
    const delegated = new Map(childAgentApprovals(approvals, delegation).map(({ request, title }) => [request, title]));
    return approvals.flatMap((request): ApprovalEntry[] => {
      if (request.conversationId === conversationId) return [{ key: request.id, request, source: null }];
      const source = delegated.get(request);
      return source === undefined ? [] : [{ key: `${request.conversationId}\u0000${request.id}`, request, source }];
    });
  }, [approvals, conversationId, delegation]);
}

export function approvalSummary(request: AgentApprovalRequest, source: string | null): RequestSummary {
  const subject = approvalSubject(request);
  const title = source ? "Subagent approval needed" : "Approval needed";
  return {
    id: approvalStatusId(request.id),
    kind: "approval",
    tone: "approval",
    icon: <ShieldAlert size={16} />,
    title,
    detail: approvalWaitingText(request) ?? undefined,
    defaultExpanded: true,
    announcement: source ? `${title} from ${source}: ${subject}` : `${title}: ${subject}`,
    attributes: {
      "data-agent-request-kind": request.kind,
      "data-agent-request-state": "approval",
      "data-agent-request-id": request.id,
      "data-child-conversation-id": source ? request.conversationId : undefined,
    },
  };
}

export function questionSummary(request: AgentInputRequest, question: AgentInputQuestion): RequestSummary {
  return {
    id: questionStatusId(request.id),
    kind: "question",
    tone: "input",
    icon: <MessageCircleQuestion size={16} />,
    title: QUESTION_WAITING,
    detail: oneLine(question.question) ?? oneLine(question.header) ?? undefined,
    defaultExpanded: true,
    announcement: `${inputRequestTitle(request.providerId)}: ${question.question}`,
    attributes: {
      "data-agent-request-kind": "input",
      "data-agent-request-state": "question",
      "data-agent-request-id": request.id,
    },
  };
}

export function secretSummary(message: SecretRequestMessage, answerable: boolean): RequestSummary {
  const { requestId, title } = message.secretRequest;
  return {
    id: secretStatusId(requestId),
    kind: "secret",
    tone: "input",
    icon: <Lock size={16} />,
    title: SECRET_WAITING,
    detail: answerable ? secretWaitingText(message) ?? undefined : SECRET_REQUEST_READ_ONLY,
    defaultExpanded: answerable,
    announcement: answerable ? `${SECRET_REQUEST_LABEL}: ${title}` : `${SECRET_WAITING}. ${SECRET_REQUEST_READ_ONLY}`,
    attributes: {
      "data-secret-request-status": requestId,
      "data-secret-request-mode": answerable ? undefined : "read-only",
    },
  };
}
