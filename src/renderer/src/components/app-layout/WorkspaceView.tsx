import type { AppSettings, Conversation } from "@shared/contracts";
import type { MessageSearchTarget } from "@shared/message-search";

import type { AppView } from "../../appView";
import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { failedNotice } from "../surfaceFailure";
import { useStableActions } from "../../hooks/useStableController";
import type { TaskNavigation } from "../../hooks/useTaskNavigation";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { openLineageAware } from "../../utils/openLineageAware";
import { requestTimelineFocus } from "../../utils/timelineFocus";
import {
  loadLibraryView,
  loadScheduledTasksView,
  loadTasksView,
} from "../lazySurfaceLoaders";
import type { LibraryTurnTarget } from "../LibraryView";
import { useSidebarProfiles } from "../sidebar/SidebarProfiles";
import { TaskCreationContext, type TaskCreator } from "../tasks/taskCreation";
import { LoadingMark } from "../ui";
import { WorkspaceScene, type WorkspaceSceneProps } from "../WorkspaceScene";
import type { AppLayoutActions, Connection } from "./types";

function ViewLoading({ view, label }: { view: string; label: string }): React.JSX.Element {
  return (
    <div className={`workspace-tool-loading ${view}-view-loading`}>
      <LoadingMark label={label} />
    </div>
  );
}

export function WorkspaceView({
  view,
  connection,
  settings,
  scene,
  taskCreator,
  taskNavigation,
  focusAddTaskRequest,
  onError,
  actions,
}: {
  view: AppView;
  connection: Connection;
  settings: AppSettings;
  scene: WorkspaceSceneProps;
  taskCreator: TaskCreator;
  taskNavigation: TaskNavigation;
  focusAddTaskRequest: number;
  onError: (message: string) => void;
  actions: AppLayoutActions;
}): React.JSX.Element {
  const { snapshot, status } = connection;
  const TasksView = useLoadedSurface(loadTasksView, view === "tasks", failedNotice("Tasks"));
  const ScheduledTasksView = useLoadedSurface(loadScheduledTasksView, view === "schedules", failedNotice("Schedules"));
  const LibraryView = useLoadedSurface(loadLibraryView, view === "library", failedNotice("The Library"));
  const { scope } = useSidebarProfiles().workScope;
  const taskActions = useStableActions({
    request: (command: CommandWithoutId, options?: { passive?: boolean }) => actions.run(command.type, command, options),
    openConversation: (conversation: Conversation) => {
      actions.selectConversation(conversation);
      actions.setView("workspace");
    },
    openArchivedConversation: (conversationId: string) => {
      void actions.run("conversation.select", { type: "conversation.select", payload: { conversationId } })
        .then(() => actions.setView("workspace"))
        .catch(() => undefined);
    },
  });
  const libraryActions = useStableActions({
    request: (command: CommandWithoutId) => actions.run(command.type, command, { passive: true, reportError: false }),
    openAnswer: (target: MessageSearchTarget) => {
      void actions.openLibraryAnswer(target);
    },
    openTurn: ({ conversationId, turnId }: LibraryTurnTarget) => {
      const target = snapshot?.conversations.find(({ id }) => id === conversationId);
      if (!target || !openLineageAware(target, snapshot, actions.selectConversation)) {
        onError("This chat is no longer available.");
        return;
      }
      actions.setView("workspace");
      requestTimelineFocus({ conversationId, turnId });
    },
  });

  if (view === "tasks") {
    return TasksView ? (
      <TasksView
        snapshot={snapshot}
        settings={settings}
        status={status}
        scope={scope}
        request={taskActions.request}
        onOpenConversation={taskActions.openConversation}
        onOpenArchivedConversation={taskActions.openArchivedConversation}
        onError={onError}
        openTaskRequest={taskNavigation.openTaskRequest}
        focusAddRequest={focusAddTaskRequest}
      />
    ) : <ViewLoading view="tasks" label="Loading tasks" />;
  }
  if (view === "schedules") {
    return ScheduledTasksView ? (
      <ScheduledTasksView
        snapshot={snapshot}
        status={status}
        scope={scope}
        refreshNonce={connection.scheduledTasksRevision}
        request={taskActions.request}
        onOpenConversation={taskActions.openConversation}
        onError={onError}
      />
    ) : <ViewLoading view="schedules" label="Loading schedules" />;
  }
  if (view === "library") {
    return LibraryView ? (
      <LibraryView
        snapshot={snapshot}
        status={status}
        request={libraryActions.request}
        onOpenAnswer={libraryActions.openAnswer}
        onOpenTurn={libraryActions.openTurn}
        onError={onError}
      />
    ) : <ViewLoading view="library" label="Loading the Library" />;
  }
  return (
    <TaskCreationContext.Provider value={taskCreator}>
      <WorkspaceScene {...scene} />
    </TaskCreationContext.Provider>
  );
}
