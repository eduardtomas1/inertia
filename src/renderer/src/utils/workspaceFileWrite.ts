import type { ClientCommand } from "@shared/contracts";
import { MAX_WORKSPACE_FILE_EDIT_BYTES } from "@shared/contracts/workspace";
import { serializeRuntimeClientCommand } from "@shared/runtime-websocket";

type WorkspaceFileWriteCommand = Extract<
  ClientCommand,
  { type: "workspace.file.write" }
>;

export type WorkspaceFileWriteIdentity = Omit<
  WorkspaceFileWriteCommand["payload"],
  "content"
>;

const PREFLIGHT_REQUEST_ID = "00000000-0000-4000-8000-000000000000";

export function workspaceFileWriteCommand(
  identity: WorkspaceFileWriteIdentity,
  content: string,
): Omit<WorkspaceFileWriteCommand, "requestId"> {
  return {
    type: "workspace.file.write",
    payload: { ...identity, content },
  };
}

export function workspaceFileWriteFitsRuntimeFrame(
  identity: WorkspaceFileWriteIdentity,
  content: string,
): boolean {
  if (new TextEncoder().encode(content).byteLength > MAX_WORKSPACE_FILE_EDIT_BYTES) return false;
  try {
    serializeRuntimeClientCommand({
      ...workspaceFileWriteCommand(identity, content),
      requestId: PREFLIGHT_REQUEST_ID,
    });
    return true;
  } catch {
    return false;
  }
}
