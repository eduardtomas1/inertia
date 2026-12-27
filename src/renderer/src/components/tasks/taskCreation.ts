import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { AppSnapshot, Conversation, ServerEvent } from "@shared/contracts";
import type { TodoTextDraft } from "@shared/todo-drafts";

import type { CommandWithoutId } from "../../lib/runtimeCommands";

/** How long the quiet "Task created" confirmation stays, matching quota notices. */
export const TASK_CREATED_NOTICE_LIFETIME_MS = 10_000;

export interface TaskCreator {
  /**
   * Creates a task written from the chat. `compose` receives the chat so the
   * caller can word the task from it; returning null creates nothing. The
   * chat is remembered as the task's source, not handed the task.
   */
  create(conversationId: string, compose: (chat: Conversation) => TodoTextDraft | null): void;
}

export interface TaskCreatedNotice {
  id: string;
  title: string;
  /** The control that asked for the task, focused again when the notice is dismissed by hand. */
  returnFocus: HTMLElement | null;
}

/**
 * Present only in the main window, where tasks can be written. Detached chats
 * render without a provider, so surfaces that read it hide their task actions.
 */
export const TaskCreationContext = createContext<TaskCreator | null>(null);

export function useTaskCreator(): TaskCreator | null {
  return useContext(TaskCreationContext);
}

function focusedElement(): HTMLElement | null {
  const active = typeof document === "undefined" ? null : document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

export function useTaskCreationController({
  snapshot,
  request,
  onError,
}: {
  snapshot: AppSnapshot | null;
  request(command: CommandWithoutId, options?: { passive?: boolean }): Promise<ServerEvent>;
  onError(message: string): void;
}): { creator: TaskCreator; notice: TaskCreatedNotice | null; dismissNotice(): void } {
  const [notice, setNotice] = useState<TaskCreatedNotice | null>(null);
  const latest = useRef({ snapshot, request, onError });
  latest.current = { snapshot, request, onError };
  const pending = useRef(new Set<string>());

  const creator = useMemo<TaskCreator>(() => ({
    create: (conversationId, compose) => {
      const current = latest.current;
      const chat = current.snapshot?.conversations.find(({ id }) => id === conversationId);
      if (!chat) {
        current.onError("That chat is no longer available.");
        return;
      }
      const draft = compose(chat);
      if (!draft) {
        current.onError("There is no text to make a task from.");
        return;
      }
      // A second click on the same message or step while the first request
      // is still in flight must not write the task twice.
      const source = `${chat.id}\u0000${draft.title}\u0000${draft.note}`;
      if (pending.current.has(source)) return;
      pending.current.add(source);
      const returnFocus = focusedElement();
      const id = crypto.randomUUID();
      void current.request({
        type: "todo.create",
        payload: {
          id,
          title: draft.title,
          note: draft.note,
          priority: null,
          dueDate: null,
          dueTime: null,
          sourceConversationId: chat.id,
          projectId: chat.projectId,
        },
      }, { passive: true })
        .then(() => setNotice({ id, title: draft.title, returnFocus }))
        // The runtime action reports the failure in the error toast.
        .catch(() => undefined)
        .finally(() => pending.current.delete(source));
    },
  }), []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  return { creator, notice, dismissNotice };
}
