import type { AppSnapshot, Conversation } from "@shared/contracts";
import { isListedConversation } from "@shared/conversation-listing";
import { MAX_PROJECT_PROFILES } from "@shared/project-profiles";

import { requestInSidebar } from "../../utils/sidebarRequests";

export type WhatsNewActionId = "create-group" | "new-profile" | "open-settings";

export type WhatsNewOffer =
  | { label: string; run: () => void }
  | { unavailable: string };

export interface WhatsNewWorkspace {
  snapshot: AppSnapshot | null;
  online: boolean;
  onOpenSettings: () => void;
}

const OFFLINE = "Available once Inertia reconnects.";

function watchesAnotherChat({ watchers }: AppSnapshot, conversation: Conversation): boolean {
  return watchers?.some(({ status, watcherConversationId }) => (
    watcherConversationId === conversation.id && status !== "detached"
  )) ?? false;
}

function canStartGroup(conversation: Conversation, now: number): boolean {
  return isListedConversation(conversation)
    && !conversation.group
    && conversation.archivedAt === null
    && conversation.settledAt === null
    && !(conversation.snoozedUntil && Date.parse(conversation.snoozedUntil) > now);
}

function createGroupOffer(snapshot: AppSnapshot, now: number): WhatsNewOffer {
  const active = snapshot.conversations.find(({ id }) => id === snapshot.activeConversationId);
  if (!active || !canStartGroup(active, now) || watchesAnotherChat(snapshot, active)) {
    return { unavailable: "To start a group, right-click a chat in the sidebar and choose Add to group, then New group." };
  }
  return {
    label: `Start a group with “${active.title}”`,
    run: () => requestInSidebar({ kind: "create-group", conversationId: active.id }),
  };
}

function newProfileOffer(snapshot: AppSnapshot): WhatsNewOffer {
  if (!snapshot.projects.some(({ workspaceKind }) => workspaceKind !== "scratch")) {
    return { unavailable: "Add a project first. Profiles are sets of projects." };
  }
  if ((snapshot.projectProfiles?.length ?? 0) >= MAX_PROJECT_PROFILES) {
    return { unavailable: `Profiles are limited to ${MAX_PROJECT_PROFILES}.` };
  }
  return { label: "New profile", run: () => requestInSidebar({ kind: "new-profile" }) };
}

export function whatsNewOffers(
  { snapshot, online, onOpenSettings }: WhatsNewWorkspace,
  now: number,
): Record<WhatsNewActionId, WhatsNewOffer> {
  const connected = online && snapshot !== null;
  return {
    "create-group": connected ? createGroupOffer(snapshot, now) : { unavailable: OFFLINE },
    "new-profile": connected ? newProfileOffer(snapshot) : { unavailable: OFFLINE },
    "open-settings": { label: "Open Settings", run: onOpenSettings },
  };
}
