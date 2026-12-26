import { FilePen, KeyRound, Terminal, type LucideIcon } from "lucide-react";
import type { AgentApprovalRequest } from "@shared/contracts";
import { RUNNING_COMMAND_INPUT_TITLE } from "@shared/approval-titles";

export type ApprovalFact = readonly [label: string, value: string];

const ACCESS_LABEL = { read: "Read", write: "Write" } as const;

const APPROVAL_KIND_PRESENTATION = {
  command: { Icon: Terminal, label: "Command approval" },
  "file-change": { Icon: FilePen, label: "File change approval" },
  permissions: { Icon: KeyRound, label: "Permission approval" },
} as const satisfies Record<AgentApprovalRequest["kind"], { Icon: LucideIcon; label: string }>;

export function approvalPresentation(request: AgentApprovalRequest): (typeof APPROVAL_KIND_PRESENTATION)[AgentApprovalRequest["kind"]] {
  return APPROVAL_KIND_PRESENTATION[request.kind] ?? APPROVAL_KIND_PRESENTATION.command;
}

export function approvalStatusId(requestId: string): string {
  return `approval:${requestId}`;
}

function detailBesides(request: AgentApprovalRequest): string | null {
  const detail = request.detail?.trim() ?? "";
  const reason = request.reason?.trim() ?? "";
  const rest = reason && detail.startsWith(reason) ? detail.slice(reason.length).trim() : detail;
  return rest && rest !== request.command?.trim() ? rest : null;
}

export function approvalReason(request: AgentApprovalRequest): string | null {
  return request.reason?.trim() || detailBesides(request);
}

export function approvalFacts(request: AgentApprovalRequest, source: string | null): ApprovalFact[] {
  const { cwd, networkScope, permissionRoots } = request;
  const facts: Array<readonly [string, string | null | undefined | false]> = [
    ["Subagent", source],
    ["Action", request.command && request.title === RUNNING_COMMAND_INPUT_TITLE && request.title],
    ["Folder", cwd && !permissionRoots.some(({ path }) => path === cwd) && cwd],
    ["Access", permissionRoots.map(({ access, path }) => `${ACCESS_LABEL[access]} ${path}`).join("\n")],
    ["Network", networkScope && `${networkScope.protocol.toUpperCase()} · ${networkScope.host}`],
    ["Details", request.reason?.trim() && detailBesides(request)],
  ];
  return facts.filter((fact): fact is ApprovalFact => Boolean(fact[1]));
}
