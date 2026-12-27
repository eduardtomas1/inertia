import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ForkCommandRunner } from "../orchestration/fork-surface";
import { noteRollbackFiles } from "../orchestration/history-session";
import type { ChatAttachment } from "@shared/contracts";
import { requestComposerEditRestore, type ComposerEditRestoreOutcome } from "../../utils/composerEditRestore";

export interface TurnEditRequest {
  retainedTurnId: string | null;
  messageId: string;
  prompt: string;
  attachments: readonly ChatAttachment[];
  restoreFiles: boolean;
}

export interface TurnEditOutcome {
  message: string;
  warning: boolean;
}

export interface TurnEditSurface {
  conversationId: string;
  rolledBack: ReadonlySet<string>;
  canRollBackToStart: boolean;
  hasOlderHistory: boolean;
  editFromHere: (request: TurnEditRequest) => Promise<TurnEditOutcome>;
}

const TurnEditContext = createContext<TurnEditSurface | null>(null);

export function useTurnEditSurface(): TurnEditSurface | null {
  return useContext(TurnEditContext);
}

function filesOutcome(outcome: "unchanged" | "restored" | "refused" | "failed", message: string | null): TurnEditOutcome {
  const detail = message ? ` ${message}` : "";
  if (outcome === "restored") return { message: `Files restored.${detail}`, warning: false };
  if (outcome === "unchanged") return { message: `Files unchanged.${detail}`, warning: false };
  if (outcome === "refused") return { message: message ? `Files were not restored: ${message}` : "Files were not restored.", warning: true };
  return { message: message ? `Restoring files failed: ${message}` : "Restoring files failed.", warning: true };
}

export function retainedTurnBefore(
  turns: readonly { id: string }[],
  turnId: string,
  rolledBack: ReadonlySet<string>,
): string | null {
  const index = turns.findIndex(({ id }) => id === turnId);
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = turns[cursor]!;
    if (!rolledBack.has(candidate.id)) return candidate.id;
  }
  return null;
}

export const EDIT_FROM_HERE_STOP_RUN = "Stop the active run before editing from here";
export const EDIT_FROM_HERE_LOAD_OLDER = "Load earlier messages to edit from here";

export function editFromHereDisabledReason(
  surface: Pick<TurnEditSurface, "canRollBackToStart" | "hasOlderHistory">,
  retainedTurnId: string | null,
  runActive: boolean,
): string | null {
  if (runActive) return EDIT_FROM_HERE_STOP_RUN;
  if (retainedTurnId !== null) return null;
  if (surface.hasOlderHistory) return EDIT_FROM_HERE_LOAD_OLDER;
  return surface.canRollBackToStart ? null : EDIT_FROM_HERE_STOP_RUN;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function composerOutcome(outcome: ComposerEditRestoreOutcome, attachments: number): TurnEditOutcome {
  if (outcome.status === "unavailable") {
    return { message: "The chat was rewound, but its message box is closed, so your prompt could not return to it.", warning: true };
  }
  const missing = attachments - outcome.attachmentsRestored;
  if (missing === 0) {
    const restored = attachments > 0 ? ` with ${plural(attachments, "attachment")}` : "";
    return { message: `Your prompt is back in the composer${restored}.`, warning: false };
  }
  const reason = outcome.attachmentFailure ? ` ${outcome.attachmentFailure}` : "";
  return {
    message: `Your prompt is back in the composer, but ${plural(missing, "attachment")} could not be restored.${reason}`,
    warning: true,
  };
}

const NO_ROLLED_BACK: ReadonlySet<string> = new Set();

export async function runEditFromHere(
  conversationId: string,
  run: ForkCommandRunner,
  request: TurnEditRequest,
): Promise<TurnEditOutcome> {
  const { conversationRollbackResultSchema } = await import("@shared/orchestration-history");
  const response = await run("conversation.rollback", {
    type: "conversation.rollback",
    payload: { conversationId, turnId: request.retainedTurnId, restoreFiles: request.restoreFiles },
  }, { reportError: false });
  if (response.type !== "request.result" || response.result.kind !== "conversation.rollback") {
    throw new Error("The service did not confirm the rewind. Reload this chat before trying again.");
  }
  const result = conversationRollbackResultSchema.parse(response.result);
  if (result.conversationId !== conversationId) throw new Error("The rewind belongs to another chat.");
  noteRollbackFiles(conversationId, result.files.outcome === "restored" ? result.retainedTurnId : null);
  const composer = composerOutcome(await requestComposerEditRestore({
    conversationId,
    messageId: request.messageId,
    text: request.prompt,
    attachments: request.attachments.map(({ id, name, mimeType, size }) => ({ id, name, mimeType, size })),
  }), request.attachments.length);
  const files = request.restoreFiles ? filesOutcome(result.files.outcome, result.files.message) : null;
  return {
    message: `${composer.message}${files ? ` ${files.message}` : ""}`,
    warning: composer.warning || (files?.warning ?? false),
  };
}

export function TurnEditSurfaceProvider({
  conversationId,
  run,
  rolledBackTurnIds,
  canRollBackToStart = false,
  hasOlderHistory = false,
  children,
}: {
  conversationId: string;
  run?: ForkCommandRunner;
  rolledBackTurnIds?: readonly string[];
  canRollBackToStart?: boolean;
  hasOlderHistory?: boolean;
  children: ReactNode;
}): React.JSX.Element {
  const rolledBack = useMemo(() => rolledBackTurnIds?.length ? new Set(rolledBackTurnIds) : NO_ROLLED_BACK, [rolledBackTurnIds]);
  const value = useMemo<TurnEditSurface | null>(() => run
    ? {
        conversationId,
        rolledBack,
        canRollBackToStart,
        hasOlderHistory,
        editFromHere: (request) => runEditFromHere(conversationId, run, request),
      }
    : null, [canRollBackToStart, conversationId, hasOlderHistory, rolledBack, run]);
  return <TurnEditContext.Provider value={value}>{children}</TurnEditContext.Provider>;
}
