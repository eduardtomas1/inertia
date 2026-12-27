import { useLayoutEffect, useRef } from "react";

import type {
  AppSnapshot,
  Conversation,
  Project,
  WorkspaceRun,
} from "@shared/contracts";
import { useLoadedSurface } from "../hooks/useLoadedSurface";
import { failedDialog } from "./surfaceFailure";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { useStableActions } from "../hooks/useStableController";
import { loadCommandPalette } from "./lazySurfaceLoaders";
import { LoadingMark } from "./ui";
import type { CommandPaletteView } from "./CommandPalette";
import type { MessageSearchHit } from "@shared/message-search";
import type { MessageSearchCommand } from "../hooks/useMessageSearch";
import type { SettingsTarget } from "../lib/settingsTarget";
import type { PaletteWorkspaceCommand } from "../utils/paletteWorkspaceCommands";
import { structurallyEqual } from "../utils/structuralEquality";

const NO_PROJECTS: Project[] = [];
const NO_CONVERSATIONS: Conversation[] = [];
const NO_RUNS: WorkspaceRun[] = [];
const NO_COMMANDS: readonly PaletteWorkspaceCommand[] = [];

function commandShapes(commands: readonly PaletteWorkspaceCommand[]): Omit<PaletteWorkspaceCommand, "run">[] {
  return commands.map(({ run: _run, ...shape }) => shape);
}

function useStableWorkspaceCommands(commands: readonly PaletteWorkspaceCommand[]): readonly PaletteWorkspaceCommand[] {
  const latest = useRef(commands);
  useLayoutEffect(() => {
    latest.current = commands;
  });
  const stable = useRef(NO_COMMANDS);
  if (!structurallyEqual(commandShapes(stable.current), commandShapes(commands))) {
    stable.current = commands.map((command) => ({
      ...command,
      run: () => latest.current.find(({ id }) => id === command.id)?.run(),
    }));
  }
  return stable.current;
}

function PaletteLoadingShell(): React.JSX.Element {
  return (
    <div className="palette-backdrop" role="presentation">
      <section className="command-palette overlay-loading-shell" aria-busy="true">
        <LoadingMark label="Loading search" />
      </section>
    </div>
  );
}

interface AppNavigationOverlaysProps {
  snapshot: AppSnapshot | null;
  paletteOpen: boolean;
  paletteView: CommandPaletteView;
  currentProjectId: string | null;
  newThreadShortcut: string;
  setPaletteOpen: (open: boolean) => void;
  setWorkspaceView: () => void;
  selectProject: (project: Project) => void;
  selectConversation: (conversation: Conversation) => void;
  selectMessage: (hit: MessageSearchHit, signal?: AbortSignal) => Promise<boolean>;
  sendCommand: MessageSearchCommand;
  createConversation: () => void;
  createConversationIn: (project: Project) => void;
  openNoProjectChat: () => void;
  importProject: () => Promise<void>;
  openSettings: (target?: SettingsTarget) => void;
  openTasks: () => void;
  openLibrary?: () => void;
  addTask: () => void;
  workspaceCommands?: readonly PaletteWorkspaceCommand[];
  groupChat?: Conversation | null;
}

export function AppNavigationOverlays({
  snapshot,
  paletteOpen,
  paletteView,
  currentProjectId,
  newThreadShortcut,
  setPaletteOpen,
  setWorkspaceView,
  selectProject,
  selectConversation,
  selectMessage,
  sendCommand,
  createConversation,
  createConversationIn,
  openNoProjectChat,
  importProject,
  openSettings,
  openTasks,
  openLibrary,
  addTask,
  workspaceCommands,
  groupChat = null,
}: AppNavigationOverlaysProps): React.JSX.Element {
  // Suspend the native preview from the always-loaded shell. Waiting for the
  // palette's lazy chunk to mount would briefly place untrusted native content
  // above the trusted command-palette surface.
  useNativePreviewSuspension(paletteOpen);
  const projects = snapshot?.projects ?? NO_PROJECTS;
  const conversations = snapshot?.conversations ?? NO_CONVERSATIONS;
  const CommandPalette = useLoadedSurface(loadCommandPalette, paletteOpen, failedDialog("Search"));
  const commands = useStableWorkspaceCommands((paletteOpen ? workspaceCommands : undefined) ?? NO_COMMANDS);
  const actions = useStableActions({
    close: () => setPaletteOpen(false),
    sendCommand,
    selectMessage,
    selectProject: (project: Project) => {
      selectProject(project);
      setWorkspaceView();
    },
    selectConversation: (conversation: Conversation) => {
      setWorkspaceView();
      selectConversation(conversation);
    },
    newThread: createConversation,
    newThreadIn: createConversationIn,
    newThreadWithoutProject: openNoProjectChat,
    addProject: () => void importProject(),
    openSettings,
    openTasks,
    openLibrary: () => openLibrary?.(),
    addTask,
  });
  return (
    <>
      {paletteOpen && (
        CommandPalette ? (
          <CommandPalette
            key={paletteView}
            open
            initialView={paletteView}
            currentProjectId={currentProjectId}
            projects={projects}
            conversations={conversations}
            newThreadShortcut={newThreadShortcut}
            onClose={actions.close}
            sendCommand={actions.sendCommand}
            onSelectMessage={actions.selectMessage}
            onSelectProject={actions.selectProject}
            onSelectConversation={actions.selectConversation}
            onNewThread={actions.newThread}
            onNewThreadIn={actions.newThreadIn}
            onNewThreadWithoutProject={actions.newThreadWithoutProject}
            onAddProject={actions.addProject}
            onOpenSettings={actions.openSettings}
            onOpenTasks={actions.openTasks}
            onOpenLibrary={openLibrary && actions.openLibrary}
            onAddTask={actions.addTask}
            workspaceCommands={commands}
            groupChat={groupChat}
            runs={snapshot?.runs ?? NO_RUNS}
          />
        ) : <PaletteLoadingShell />
      )}
    </>
  );
}
