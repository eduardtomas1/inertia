import { useEffect, useRef } from "react";
import type { AppSettings, AppSnapshot, Project } from "@shared/contracts";
import type { ConversationGroup } from "@shared/conversation-groups";

import type { NewConversationLocation } from "../lib/newConversation";
import { defaultConversationPayloadForProject } from "../utils/defaultConversationSelection";
import { focusNewChatComposer } from "../utils/focusNewChatComposer";
import { deliverNewChatDraft, newChatDraftTarget, pendingNewChatDraft, type PendingNewChatDraft } from "../utils/newChatDraft";
import type { WorkspaceAuthority } from "./useWorkspaceAuthority";

export type CreateConversation = (
  targetProject?: Project | null,
  location?: NewConversationLocation,
  options?: { draft?: string; group?: ConversationGroup },
) => void;

export function useNewChatCreation({
  snapshot,
  settings,
  project,
  authority: { selectionGenerationRef, conversationCreateQueue },
  deactivateGlobalChat,
  openNoProjectChat,
  discardDraft,
  showWorkspace,
  setActionError,
}: {
  snapshot: AppSnapshot | null;
  settings: AppSettings;
  project: Project | null;
  authority: Pick<WorkspaceAuthority, "selectionGenerationRef" | "conversationCreateQueue">;
  deactivateGlobalChat: () => void;
  openNoProjectChat: () => void;
  discardDraft: () => void;
  showWorkspace: () => void;
  setActionError: (message: string) => void;
}): CreateConversation {
  const pendingDraftRef = useRef<PendingNewChatDraft | null>(null);
  useEffect(() => {
    const pending = pendingDraftRef.current;
    if (!pending) return;
    const target = newChatDraftTarget(snapshot, pending);
    if (!target) return;
    pendingDraftRef.current = null;
    deliverNewChatDraft(target, pending.text);
  }, [snapshot]);
  return (targetProject = project, location = { kind: "defaults" }, options = {}) => {
    if (!targetProject) { openNoProjectChat(); return; }
    if (!snapshot) return;
    deactivateGlobalChat();
    const pendingDraft = options.draft?.trim()
      ? pendingNewChatDraft(snapshot, targetProject.id, options.draft)
      : null;
    pendingDraftRef.current = pendingDraft;
    const payload = defaultConversationPayloadForProject(
      snapshot,
      settings,
      targetProject.id,
      location,
    );
    const generation = ++selectionGenerationRef.current;
    void conversationCreateQueue("conversation.create", {
      type: "conversation.create",
      payload: options.group ? { ...payload, group: options.group } : payload,
    })
      .then(() => {
        if (generation !== selectionGenerationRef.current) return;
        discardDraft();
        showWorkspace();
        focusNewChatComposer();
      })
      .catch((error: unknown) => {
        if (pendingDraftRef.current === pendingDraft) pendingDraftRef.current = null;
        if (generation === selectionGenerationRef.current) {
          setActionError(error instanceof Error ? error.message : "The new chat could not be created.");
        }
      });
  };
}
