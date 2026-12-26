import { FilePen, KeyRound, Terminal, type LucideIcon } from "lucide-react";
import type { AgentApprovalRequest } from "@shared/contracts";

export const APPROVAL_KIND_PRESENTATION = {
  command: { Icon: Terminal, label: "Command approval", noun: "Command" },
  "file-change": { Icon: FilePen, label: "File change approval", noun: "File change" },
  permissions: { Icon: KeyRound, label: "Permission approval", noun: "Permissions" },
} as const satisfies Record<AgentApprovalRequest["kind"], { Icon: LucideIcon; label: string; noun: string }>;

export function approvalPresentation(request: AgentApprovalRequest): (typeof APPROVAL_KIND_PRESENTATION)[AgentApprovalRequest["kind"]] {
  return APPROVAL_KIND_PRESENTATION[request.kind] ?? APPROVAL_KIND_PRESENTATION.command;
}

export function approvalStatusId(requestId: string): string {
  return `approval:${requestId}`;
}

export function approvalSubject(request: AgentApprovalRequest): string {
  return request.command?.trim() || request.title;
}

export function approvalDetailRows(request: AgentApprovalRequest): Array<[string, string]> {
  return ([
    ["Location", request.cwd],
    ["Network", request.networkScope && `${request.networkScope.protocol.toUpperCase()} · ${request.networkScope.host}`],
    ["Requested access", request.permissionRoots.length > 0 && request.permissionRoots.map(({ access, path }) => `${access}: ${path}`).join(" · ")],
  ] as Array<[string, string | null | false]>).filter((row): row is [string, string] => Boolean(row[1]));
}

export function approvalDetail(request: AgentApprovalRequest): string | null {
  const detail = request.detail?.trim();
  if (!detail) return null;
  return detail === request.command?.trim() || detail === request.reason?.trim() ? null : detail;
}
