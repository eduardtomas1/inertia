import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import type {
  ChatAttachment,
  Project,
  ServerEvent,
  TurnRequestContext,
} from "@shared/contracts";
import type { ProjectImportInput } from "../../../shared/project-import";
import type { AppView } from "../appView";
import type { CommandWithoutId } from "../lib/runtimeCommands";
import type { TranscriptMessageSendAcceptance } from "../utils/transcriptNavigation";
import { readPersistedDraftConversation, writePersistedDraftConversation } from "../utils/draftConversationPersistence";
import { focusNewChatComposer } from "../utils/focusNewChatComposer";

type DraftConversationNavigation = {
  changeProject: (projectId: string) => void;
  discard: () => void;
  clear: () => void;
  importProject: (input?: ProjectImportInput) => Promise<boolean>;
  sendFromComposer: (
    content: string,
    attachments: ChatAttachment[],
    context?: TurnRequestContext,
  ) => Promise<TranscriptMessageSendAcceptance | null>;
  start: (projectId: string, independent?: boolean, resume?: boolean) => void;
};

type SelectionCommandQueue = (
  key: string,
  command: CommandWithoutId,
) => Promise<ServerEvent>;

export function useProjectChatNavigation({
  project,
  newChatProject,
  projects,
  busyAction,
  draftConversation,
  selectionCommandQueue,
  conversationSelectionGenerationRef,
  clearSplitPanes,
  setSidebarOpen,
  setView,
  setActionError,
}: {
  project: Project | null;
  newChatProject: Project | null;
  projects: Project[];
  busyAction: string | null;
  draftConversation: DraftConversationNavigation;
  selectionCommandQueue: SelectionCommandQueue;
  conversationSelectionGenerationRef: MutableRefObject<number>;
  clearSplitPanes: () => void;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  setView: Dispatch<SetStateAction<AppView>>;
  setActionError?: (message: string) => void;
}) {
  const [globalChatActive, setGlobalChatActive] = useState(false);
  const globalChatGenerationRef = useRef(0);
  const resumeSearchDraftRef = useRef(false);
  const {
    changeProject: changeDraftProject,
    clear: clearDraft,
    discard: discardDraft,
    importProject: importDraftProject,
    sendFromComposer,
    start: startDraft,
  } = draftConversation;
  const [pendingScratch, setPendingScratch] = useState<{ projectId: string; generation: number; change: boolean } | null>(null);

  const requestScratch = useCallback((change: boolean): void => {
    const generation = ++globalChatGenerationRef.current;
    conversationSelectionGenerationRef.current += 1;
    void selectionCommandQueue("project.ensure-scratch", { type: "project.ensure-scratch", payload: {} }).then((event) => {
      if (generation !== globalChatGenerationRef.current) return;
      if (event.type !== "request.result" || event.result.kind !== "project.created") {
        throw new Error("The local service could not prepare a chat without a project.");
      }
      setPendingScratch({ projectId: event.result.projectId, generation, change });
    }).catch((error: unknown) => {
      if (generation === globalChatGenerationRef.current) setActionError?.(error instanceof Error ? error.message : "Could not start without a project.");
    });
  }, [conversationSelectionGenerationRef, selectionCommandQueue, setActionError]);

  useEffect(() => {
    if (!pendingScratch) return;
    if (pendingScratch.generation !== globalChatGenerationRef.current) { setPendingScratch(null); return; }
    if (!projects.some(({ id }) => id === pendingScratch.projectId)) return;
    if (pendingScratch.change) changeDraftProject(pendingScratch.projectId);
    else startDraft(pendingScratch.projectId, true);
    setPendingScratch(null);
    clearSplitPanes();
    setView("home");
    setSidebarOpen(false);
    setGlobalChatActive(true);
    if (!pendingScratch.change) focusNewChatComposer();
  }, [pendingScratch, projects, changeDraftProject, startDraft, setView, setSidebarOpen, clearSplitPanes]);

  const openNoProjectChat = useCallback(() => requestScratch(false), [requestScratch]);

  const deactivateGlobalChat = useCallback(() => {
    globalChatGenerationRef.current += 1;
    conversationSelectionGenerationRef.current += 1;
    setGlobalChatActive(false);
  }, [conversationSelectionGenerationRef]);
  const exitGlobalChat = useCallback((preserveDraft = false) => {
    deactivateGlobalChat();
    if (preserveDraft) {
      resumeSearchDraftRef.current = true;
      const stored = readPersistedDraftConversation();
      if (stored) writePersistedDraftConversation({ ...stored, resumeAfterSearch: true });
      clearDraft();
    } else if (globalChatActive || !(resumeSearchDraftRef.current || readPersistedDraftConversation()?.resumeAfterSearch)) {
      resumeSearchDraftRef.current = false;
      discardDraft();
    }
  }, [clearDraft, deactivateGlobalChat, discardDraft, globalChatActive]);

  const navigateToView = useCallback((nextView: AppView) => {
    if (nextView !== "workspace") {
      conversationSelectionGenerationRef.current += 1;
    }
    if (nextView !== "home") {
      if (globalChatActive) exitGlobalChat();
      else deactivateGlobalChat();
    }
    setView(nextView);
  }, [
    conversationSelectionGenerationRef,
    deactivateGlobalChat,
    exitGlobalChat,
    globalChatActive,
    setView,
  ]);

  const sendMessage = useCallback(async (
    ...args: Parameters<DraftConversationNavigation["sendFromComposer"]>
  ): ReturnType<DraftConversationNavigation["sendFromComposer"]> => {
    const generation = globalChatGenerationRef.current;
    const acceptance = await sendFromComposer(...args);
    if (acceptance && globalChatActive
      && generation === globalChatGenerationRef.current) {
      setGlobalChatActive(false);
      setView("workspace");
    }
    return acceptance;
  }, [globalChatActive, sendFromComposer, setView]);

  const openGlobalChat = useCallback((): void => {
    globalChatGenerationRef.current += 1;
    conversationSelectionGenerationRef.current += 1;
    const targetProject = newChatProject ?? projects[0] ?? null;
    clearSplitPanes();
    setView("home");
    setSidebarOpen(false);
    if (!targetProject) {
      requestScratch(false);
      return;
    }
    if (resumeSearchDraftRef.current || readPersistedDraftConversation()?.resumeAfterSearch) startDraft(targetProject.id, true, true);
    else startDraft(targetProject.id, true);
    resumeSearchDraftRef.current = false;
    setGlobalChatActive(true);
    focusNewChatComposer();
  }, [
    conversationSelectionGenerationRef,
    newChatProject,
    projects,
    requestScratch,
    startDraft,
    setSidebarOpen,
    setView,
    clearSplitPanes,
  ]);

  const selectGlobalChatProject = useCallback((nextProject: Project | null): void => {
    if (!nextProject) { requestScratch(true); return; }
    globalChatGenerationRef.current += 1;
    changeDraftProject(nextProject.id);
  }, [changeDraftProject, requestScratch]);

  const importProject = useCallback(async (input?: ProjectImportInput) => {
    if (busyAction) {
      if (input) throw new Error("Wait for the current action to finish before adding a project.");
      return;
    }
    deactivateGlobalChat();
    try {
      if (!await importDraftProject(input)) return;
      setView("workspace");
      setSidebarOpen(false);
    } catch (error) { if (input) throw error; /* Native callers receive the existing error toast. */ }
  }, [
    busyAction,
    deactivateGlobalChat,
    importDraftProject,
    setSidebarOpen,
    setView,
  ]);

  const selectProject = useCallback((nextProject: Project) => {
    if (nextProject.id === project?.id) {
      if (globalChatActive) {
        exitGlobalChat();
        setView("workspace");
      }
      return;
    }
    exitGlobalChat();
    conversationSelectionGenerationRef.current += 1;
    void selectionCommandQueue("project.select", {
      type: "project.select",
      payload: { projectId: nextProject.id },
    }).then(() => clearSplitPanes()).catch(() => undefined);
  }, [
    conversationSelectionGenerationRef,
    exitGlobalChat,
    globalChatActive,
    project?.id,
    selectionCommandQueue,
    setView,
    clearSplitPanes,
  ]);

  return {
    globalChatActive,
    deactivateGlobalChat,
    exitGlobalChat,
    importProject,
    navigateToView,
    openGlobalChat,
    openNoProjectChat,
    selectGlobalChatProject,
    selectProject,
    sendMessage,
  };
}
