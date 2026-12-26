import type { Conversation, ServerEvent } from "@shared/contracts";

import { useLoadedSurface } from "../../hooks/useLoadedSurface";
import { failedDialog } from "../surfaceFailure";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import { openLineageAware } from "../../utils/openLineageAware";
import { DialogPresence } from "../DialogPresence";
import { loadDailyWorkDialog } from "../lazySurfaceLoaders";
import type { Connection } from "./types";

export function DailyWorkHost({ open, connection, request, selectConversation, onClose, onOpened }: {
  open: boolean;
  connection: Connection;
  request: (command: CommandWithoutId) => Promise<ServerEvent>;
  selectConversation: (conversation: Conversation) => void;
  onClose: () => void;
  onOpened: () => void;
}): React.JSX.Element {
  const { snapshot, status } = connection;
  const DailyWorkDialog = useLoadedSurface(loadDailyWorkDialog, open, failedDialog("Daily work"));
  return (
    <DialogPresence open={open}>
      {DailyWorkDialog && (
        <DailyWorkDialog
          open={open}
          status={status}
          request={request}
          onClose={onClose}
          onOpenConversation={(conversationId) => {
            const selected = snapshot?.conversations.find(({ id }) => id === conversationId);
            if (!selected || !openLineageAware(selected, snapshot, selectConversation)) return;
            onClose();
            onOpened();
          }}
        />
      )}
    </DialogPresence>
  );
}
