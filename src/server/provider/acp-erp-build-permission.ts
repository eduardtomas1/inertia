import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
} from "@agentclientprotocol/sdk/unstable";

import { matchErpBuildCommand } from "../erp/erp-build-command-matcher";
import { acpAttachmentReadAllowed } from "./attachment-read-grant";
import type { ProviderRunInput } from "./contracts";

const COMMAND_KEYS = ["command", "cmd", "CommandLine", "command_line", "commandLine", "script"] as const;
const MAX_COMMAND_PARTS = 256;

/** POSIX-quotes an argument vector so the matcher sees its original words. */
function shellJoin(parts: readonly unknown[]): string | undefined {
  if (parts.length === 0 || parts.length > MAX_COMMAND_PARTS || parts.some((part) => typeof part !== "string")) {
    return undefined;
  }
  return (parts as string[])
    .map((part) => part.length > 0 && !/[\s'"\\$`;&|<>()]/u.test(part) ? part : `'${part.replaceAll("'", "'\\''")}'`)
    .join(" ");
}

/**
 * Shell command text an ACP tool call asks permission to run. Providers name
 * the command differently in `rawInput`; an execute call's title usually
 * repeats it. Other tool kinds only count when they carry a command field.
 */
export function acpToolCallCommands(toolCall: RequestPermissionRequest["toolCall"]): string[] {
  const commands: string[] = [];
  const rawInput = toolCall.rawInput;
  if (typeof rawInput === "object" && rawInput !== null && !Array.isArray(rawInput)) {
    for (const key of COMMAND_KEYS) {
      const value = (rawInput as Record<string, unknown>)[key];
      if (typeof value === "string" && value.length > 0) commands.push(value);
      else if (Array.isArray(value)) {
        const joined = shellJoin(value);
        if (joined) commands.push(joined);
      }
    }
  }
  if (toolCall.kind === "execute" && typeof toolCall.title === "string" && toolCall.title.length > 0) {
    commands.push(toolCall.title);
  }
  return commands;
}

/**
 * The permission answer that refuses an Etendo/Openbravo build action in a
 * chat that leaves those actions to the user, or null to continue with the
 * harness's usual policy. A one-shot reject is chosen when offered, so the
 * agent sees a refusal rather than a cancelled turn; never a persisted one.
 */
export function acpErpBuildPermissionRefusal(
  params: Pick<RequestPermissionRequest, "toolCall" | "options">,
  input: Pick<ProviderRunInput, "erpBuildGuard">,
): RequestPermissionResponse | null {
  if (!input.erpBuildGuard) return null;
  if (!acpToolCallCommands(params.toolCall).some((command) => matchErpBuildCommand(command) !== null)) {
    return null;
  }
  const reject = params.options.find(({ kind }) => kind === "reject_once");
  return reject
    ? { outcome: { outcome: "selected", optionId: reject.optionId } }
    : { outcome: { outcome: "cancelled" } };
}

/**
 * Answers an ACP permission request Inertia decides without asking anyone: a
 * read of this chat's own attachments is allowed once (`allow` is the
 * harness's one-shot allow option), and an ERP build command the chat leaves
 * to the user is refused. Null continues with the harness's usual policy.
 */
export function acpPermissionPreflight(
  params: RequestPermissionRequest,
  input: Pick<ProviderRunInput, "attachmentReadRoots" | "erpBuildGuard">,
  allow: { optionId: string } | null | undefined,
): RequestPermissionResponse | null {
  if (allow && acpAttachmentReadAllowed(params, input.attachmentReadRoots)) {
    return { outcome: { outcome: "selected", optionId: allow.optionId } };
  }
  return acpErpBuildPermissionRefusal(params, input);
}
