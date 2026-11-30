import type { AssistantCitationNoticeKind } from "./assistantCitationFocus";

export interface AssistantCitationNoticeCopy {
  title: string;
  description: string;
}

export const ASSISTANT_CITATION_COPY = {
  composerUnavailable: {
    title: "The composer is not ready",
    description: "Try citing the selection after the connection or pending input is resolved.",
  },
  couldNotOpen: {
    title: "Could not open the cited response",
    description: "Click the citation to try again.",
  },
  couldNotLoad: {
    title: "Could not load the cited response",
    description: "Load earlier turns, then click the citation to try again. Your saved quote is unchanged.",
  },
  unavailable: {
    title: "The cited response is unavailable",
    description: "It may have been removed. The selected text is still saved in your citation.",
  },
  notAssistant: {
    title: "The citation does not refer to an assistant response",
    description: "The selected text is still saved in your citation.",
  },
  changed: {
    title: "The quoted text has changed",
    description: "Showing the source response. The saved quote is unchanged.",
  },
} as const satisfies Record<AssistantCitationNoticeKind, AssistantCitationNoticeCopy>;
