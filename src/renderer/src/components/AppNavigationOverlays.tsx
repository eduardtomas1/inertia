import type {
  AppSnapshot,
  Conversation,
  Project,
} from "@shared/contracts";
import { useLoadedSurface } from "../hooks/useLoadedSurface";
import { useNativePreviewSuspension } from "../hooks/useNativePreviewSuspension";
import { loadCommandPalette } from "./lazySurfaceLoaders";
import { LoadingMark } from "./ui";
import type { CommandPaletteView } from "./CommandPalette";
import type { MessageSearchHit } from "@shared/message-search";
import type { MessageSearchCommand } from "../hooks/useMessageSearch";
import type { SettingsTarget } from "../lib/settingsTarget";
import type { PaletteWorkspaceCommand } from "../utils/paletteWorkspaceCommands";
import { profilePaletteCommands } from "../utils/profilePaletteCommands";
import { groupPaletteCommands } from "./sidebar/groupPaletteCommands";
import { useSidebarGroupActions } from "./sidebar/SidebarGroupActions";
import { useSidebarProfiles } from "./sidebar/SidebarProfiles";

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
  const projects = snapshot?.projects ?? [];
  const conversations = snapshot?.conversations ?? [];
  const CommandPalette = useLoadedSurface(loadCommandPalette, paletteOpen);
  const profiles = useSidebarProfiles();
  const groupActions = useSidebarGroupActions();
  const groupCommands = paletteOpen && groupActions && groupChat
    ? groupPaletteCommands(groupActions, conversations, snapshot?.runs ?? [], groupChat, Date.now())
    : [];
  return (
    <>
      {paletteOpen && (
        CommandPalette ? (
          <CommandPalette
            open
            initialView={paletteView}
            currentProjectId={currentProjectId}
            projects={projects}
            conversations={conversations}
            newThreadShortcut={newThreadShortcut}
            onClose={() => setPaletteOpen(false)}
            sendCommand={sendCommand}
            onSelectMessage={selectMessage}
            onSelectProject={(project) => {
              selectProject(project);
              setWorkspaceView();
            }}
            onSelectConversation={(conversation) => {
              setWorkspaceView();
              selectConversation(conversation);
            }}
            onNewThread={createConversation}
            onNewThreadIn={createConversationIn}
            onNewThreadWithoutProject={openNoProjectChat}
            onAddProject={() => void importProject()}
            onOpenSettings={openSettings}
            onOpenTasks={openTasks}
            onOpenLibrary={openLibrary}
            onAddTask={addTask}
            workspaceCommands={[
              ...(workspaceCommands ?? []),
              ...groupCommands,
              ...profilePaletteCommands(profiles.platform, profiles.workScope),
            ]}
          />
        ) : <PaletteLoadingShell />
      )}
    </>
  );
}
