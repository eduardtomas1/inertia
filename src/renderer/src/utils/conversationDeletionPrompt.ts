import type { AppSnapshot, Conversation } from "@shared/contracts";
import { subagentDescendantCount } from "@shared/conversation-ancestry";

export function conversationDeletionPrompt(
  thread: Pick<Conversation, "title" | "projectId" | "worktreePath"> & { id?: string },
  snapshot: AppSnapshot | null,
): string {
  const agents = thread.id && snapshot ? subagentDescendantCount(thread.id, snapshot) : 0;
  const target = agents > 0 ? `“${thread.title}” and its ${agents} ${agents === 1 ? "agent" : "agents"}` : `“${thread.title}”`;
  const prompt = `Delete ${target}? This cannot be undone.`;
  const scratch = snapshot?.projects.some(({ id, workspaceKind }) => (
    id === thread.projectId && workspaceKind === "scratch"
  ));
  if (!scratch || !thread.worktreePath) return prompt;
  return `${prompt} Its chat folder is kept at ${thread.worktreePath}.`;
}
