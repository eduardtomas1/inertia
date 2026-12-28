import type { Conversation } from "./contracts/app";
import type {
  GroupContext,
  GroupContextIdentity,
  GroupContextSelection,
} from "./conversation-group-context-schemas";

import { GROUP_ASSIGNMENT_FIELDS, GROUP_ASSIGNMENT_LABELS, validGroupNote } from "./conversation-group-fields";

export * from "./conversation-group-fields";

export function groupContextIdentity(
  conversation: Pick<Conversation, "id" | "projectId" | "providerId" | "modelSelection">,
): GroupContextIdentity {
  const { harnessId, backendProfileId, backendConfigurationRevision } = conversation.modelSelection;
  return {
    conversationId: conversation.id,
    projectId: conversation.projectId,
    providerId: conversation.providerId,
    harnessId,
    backendProfileId,
    backendConfigurationRevision,
  };
}

export function sameGroupIdentity(left: GroupContextIdentity, right: GroupContextIdentity): boolean {
  return left.conversationId === right.conversationId && left.projectId === right.projectId
    && left.providerId === right.providerId && left.harnessId === right.harnessId && left.backendProfileId === right.backendProfileId
    && left.backendConfigurationRevision === right.backendConfigurationRevision;
}

export function groupContextText(
  context: GroupContext,
  selection: GroupContextSelection,
  titleFor?: (conversationId: string) => string | undefined,
): string | null {
  const parts: string[] = [];
  if ((selection.brief && !context.brief.trim()) || (selection.decisions && !context.decisions.trim())) return null;
  if (selection.brief) parts.push("Brief\n" + context.brief);
  if (selection.decisions) parts.push("Decisions\n" + context.decisions);
  const selected = new Map(selection.members.map((item) => [item.conversationId, item]));
  if (selected.size !== selection.members.length || (selection.includeTitles && !selected.size)) return null;
  const assignments: { title: string | undefined; lines: string[] }[] = [];
  const counts = new Map<string, number>();
  for (const member of context.members) {
    const choice = selected.get(member.conversationId);
    if (!choice) continue;
    if (choice.projectId !== member.projectId || !choice.fields.length) return null;
    const lines = GROUP_ASSIGNMENT_FIELDS.filter((field) => choice.fields.includes(field) && member[field].trim())
      .map((field) => GROUP_ASSIGNMENT_LABELS[field] + " · " + member[field]);
    if (lines.length !== choice.fields.length) return null;
    let title: string | undefined;
    if (selection.includeTitles) {
      title = titleFor?.(member.conversationId)?.trim().replace(/\s+/gu, " ");
      if (!title || !validGroupNote(title)) return null;
      counts.set(title, (counts.get(title) ?? 0) + 1);
    }
    assignments.push({ title, lines });
    selected.delete(member.conversationId);
  }
  if (selected.size > 0 || (!parts.length && !assignments.length)) return null;
  const occurrences = new Map<string, number>();
  for (const [index, { title, lines }] of assignments.entries()) {
    if (title && (counts.get(title) ?? 0) > 1) {
      const number = (occurrences.get(title) ?? 0) + 1;
      occurrences.set(title, number);
      lines.unshift("Chat " + number + " · " + title);
    } else if (title) lines.unshift("Chat · " + title);
    else if (assignments.length > 1) lines.unshift("Chat " + (index + 1));
    parts.push(lines.join("\n"));
  }
  return ["Group notes (for reference)", ...parts].join("\n\n");
}
