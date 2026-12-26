import { useCallback, useMemo } from "react";

import type { InertiaConnection } from "../../hooks/useInertiaConnection";
import type { CommandRunner, CommandWithoutId } from "../../lib/runtimeCommands";
import { savedAnswersByMessage, type LibraryAnswerController } from "./LibraryAnswerContext";

export function useLibraryAnswers(
  { snapshot, status }: InertiaConnection,
  run: CommandRunner,
  onError: (message: string) => void,
): LibraryAnswerController {
  const request = useCallback(
    (command: CommandWithoutId) => run(command.type, command, { passive: true, reportError: false }),
    [run],
  );
  const library = snapshot?.library;
  return useMemo(() => ({
    library: library ?? null,
    savedByMessageId: savedAnswersByMessage(library),
    online: status === "online",
    request,
    onError,
  }), [library, onError, request, status]);
}
