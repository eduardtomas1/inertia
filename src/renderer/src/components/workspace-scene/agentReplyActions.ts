import type { AgentApprovalDecision, AgentApprovalRequest, AgentInputRequest } from "@shared/contracts";

import type { CommandRunner } from "../../lib/runtimeCommands";

export function agentReplyActions(run: CommandRunner) {
  return {
    respondToApproval: async (
      { conversationId, id: requestId }: AgentApprovalRequest,
      decision: AgentApprovalDecision,
    ): Promise<void> => {
      await run("agent.approval.respond", {
        type: "agent.approval.respond",
        payload: { conversationId, requestId, decision },
      });
    },
    respondToInput: async (
      { conversationId, id: requestId }: AgentInputRequest,
      answers: Record<string, string[]>,
    ): Promise<void> => {
      await run("agent.input.respond", {
        type: "agent.input.respond",
        payload: { conversationId, requestId, answers },
      });
    },
  };
}
