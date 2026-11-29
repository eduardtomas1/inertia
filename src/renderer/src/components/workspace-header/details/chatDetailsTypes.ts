import type { RefObject } from "react";
import type { DetectedEditor, EditorId, PreferredEditor } from "@shared/editor-ids";
import type { OpenDelegatedAgent } from "../../orchestration/delegated-agents-contract";
import type { DelegatedAgentShell } from "../../orchestration/delegated-agents-model";

export interface ChatDetailsSource {
  conversations: readonly DelegatedAgentShell[];
  openAgent: OpenDelegatedAgent;
}

export interface ChatDetailsCardProps {
  conversationId: string;
  checkoutPath: string | undefined;
  preferredEditor: PreferredEditor | undefined;
  detectedEditors: readonly DetectedEditor[] | undefined;
  details: ChatDetailsSource | null | undefined;
  onOpenFolder: () => void;
  onOpenInEditor: ((editor: EditorId) => void) | undefined;
  onAddAction: (() => void) | undefined;
}

export interface ChatDetailsProps extends ChatDetailsCardProps {
  headerRef: RefObject<HTMLElement | null>;
  toggleSlot: HTMLElement;
}
