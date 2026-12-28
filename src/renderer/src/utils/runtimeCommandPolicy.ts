import type { z } from "zod";
import type { ClientCommand } from "@shared/contracts";
import type { phase5QueueCommandSchemas } from "@shared/contracts/client-command/agent";
import {
  AGENT_WORKFLOW_REQUEST_TIMEOUT_MS,
  BACKEND_PROFILE_DISCOVERY_REQUEST_TIMEOUT_MS,
  BACKEND_PROFILE_PROBE_REQUEST_TIMEOUT_MS,
  CLI_TRANSCRIPT_REQUEST_TIMEOUT_MS,
  CONVERSATION_DETAIL_REQUEST_TIMEOUT_MS,
  CONVERSATION_COMPACTION_REQUEST_TIMEOUT_MS,
  CONVERSATION_COMPACT_AND_SEND_REQUEST_TIMEOUT_MS,
  DUO_CANCEL_REQUEST_TIMEOUT_MS,
  DUO_DISPATCH_REQUEST_TIMEOUT_MS,
  GIT_MUTATION_REQUEST_TIMEOUT_MS,
  GIT_READ_REQUEST_TIMEOUT_MS,
  GIT_REFRESH_REQUEST_TIMEOUT_MS,
  MESSAGE_SEND_REQUEST_TIMEOUT_MS,
  PROVIDER_MAINTENANCE_REFRESH_REQUEST_TIMEOUT_MS,
  PROVIDER_REFRESH_REQUEST_TIMEOUT_MS,
  REVIEW_OPERATION_REQUEST_TIMEOUT_MS,
  UPDATES_RUN_REQUEST_TIMEOUT_MS,
  WORKSPACE_ENTRY_REQUEST_TIMEOUT_MS,
  WORKSPACE_FILE_MUTATION_REQUEST_TIMEOUT_MS,
  WORKSPACE_FILE_REQUEST_TIMEOUT_MS,
  WORKSPACE_GIT_REFRESH_REQUEST_TIMEOUT_MS,
} from "@shared/runtime-command-timeouts";
import type { RuntimeCommandDelivery } from "./connectionMessages";

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const LONG_MUTATION_REQUEST_TIMEOUT_MS = 150_000;

interface RuntimeCommandPolicy {
  timeoutMs: number;
  timeoutDelivery: Exclude<RuntimeCommandDelivery, "not-sent">;
}

const shortRetrySafe = {
  timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "rejected",
} as const satisfies RuntimeCommandPolicy;
const shortMutation = {
  timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "ambiguous",
} as const satisfies RuntimeCommandPolicy;
const longMutation = {
  timeoutMs: LONG_MUTATION_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "ambiguous",
} as const satisfies RuntimeCommandPolicy;
const agentWorkflowRead = {
  timeoutMs: AGENT_WORKFLOW_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "rejected",
} as const satisfies RuntimeCommandPolicy;
const gitRead = {
  timeoutMs: GIT_READ_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "rejected",
} as const satisfies RuntimeCommandPolicy;
const gitMutation = {
  timeoutMs: GIT_MUTATION_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "ambiguous",
} as const satisfies RuntimeCommandPolicy;
const workspaceEntryRead = {
  timeoutMs: WORKSPACE_ENTRY_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "rejected",
} as const satisfies RuntimeCommandPolicy;
const workspaceFileRead = {
  timeoutMs: WORKSPACE_FILE_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "rejected",
} as const satisfies RuntimeCommandPolicy;
const reviewOperation = {
  timeoutMs: REVIEW_OPERATION_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "ambiguous",
} as const satisfies RuntimeCommandPolicy;
const duoCancellation = {
  timeoutMs: DUO_CANCEL_REQUEST_TIMEOUT_MS,
  timeoutDelivery: "ambiguous",
} as const satisfies RuntimeCommandPolicy;

type Phase5QueueCommandType = z.infer<(typeof phase5QueueCommandSchemas)[number]>["type"];
type SupportedClientCommandType = ClientCommand["type"] | Phase5QueueCommandType;

// Keep this total over ClientCommand["type"]. A new protocol command must
// choose its timeout and timeout-delivery semantics before TypeScript accepts
// it; it must never inherit a silent renderer default.
const RUNTIME_COMMAND_POLICIES = {
  "conversation.fork": longMutation,
  "conversation.fork.history": shortRetrySafe,
  "conversation.rollback": longMutation,
  "conversation.merge-back": shortMutation,
  "delegation.task.cancel": shortMutation,
  "delegation.task.read": shortRetrySafe,
  "delegation.delivery.dismiss": shortMutation,
  "delegation.delivery.send": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "delegation.wake.set": shortMutation,
  "observed-child.read": shortRetrySafe,
  "conversation.cli.scan": shortRetrySafe,
  "conversation.cli.preview": { timeoutMs: CLI_TRANSCRIPT_REQUEST_TIMEOUT_MS, timeoutDelivery: "rejected" },
  "conversation.cli.import": { timeoutMs: CLI_TRANSCRIPT_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "conversation.limit-reset.get": { timeoutMs: 60000, timeoutDelivery: "rejected" },
  "conversation.limit-reset.schedule": longMutation,
  "conversation.limit-reset.cancel": shortMutation,
  "conversation.limit-reset.resume": shortMutation,
  "conversation.limit-reset.snooze": longMutation,
  "message.queue.get": shortRetrySafe,
  "message.queue.enqueue": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "message.queue.remove": shortMutation,
  "message.queue.send": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "message.queue.edit": shortMutation,
  "message.queue.resume": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "message.queue.reorder": shortMutation,
  "message.queue.reconfirm": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "message.queue.stop-and-send": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "activity.acknowledge": shortMutation,
  "activity.dismiss": shortMutation,
  "activity.mark-seen": shortMutation,
  "activity.stop": shortMutation,
  "agent.approval.respond": shortMutation,
  "agent.goal.clear": {
    timeoutMs: AGENT_WORKFLOW_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "agent.goal.set": {
    timeoutMs: AGENT_WORKFLOW_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "agent.input.respond": shortMutation,
  "agent.commands.list": agentWorkflowRead,
  "agent.skills.list": agentWorkflowRead,
  "agent.skills.preview": agentWorkflowRead,
  "agent.stop": shortMutation,
  "agent.subagent.stop": shortMutation,
  "agent.subagent.background": shortMutation,
  "agent.workflow.load": agentWorkflowRead,
  "agent.workflow.saved.load": agentWorkflowRead,
  "backend.default.clear": shortMutation,
  "backend.default.set": shortMutation,
  "backend.profile.create": shortMutation,
  "backend.profile.credential-revision": shortMutation,
  "backend.profile.delete": shortMutation,
  "backend.profile.discover-models": {
    timeoutMs: BACKEND_PROFILE_DISCOVERY_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "rejected",
  },
  "backend.profile.get": shortRetrySafe,
  "backend.profile.probe": {
    timeoutMs: BACKEND_PROFILE_PROBE_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "backend.profile.update": shortMutation,
  "checkpoint.revert": longMutation,
  "conversation.archive": shortMutation,
  "conversation.compact": {
    timeoutMs: CONVERSATION_COMPACTION_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "conversation.compact-and-send": {
    timeoutMs: CONVERSATION_COMPACT_AND_SEND_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "conversation.create": gitMutation,
  "conversation.context.create": shortMutation,
  "conversation.context.agent.respond": shortMutation,
  "conversation.background-tasks.get": shortRetrySafe,
  "conversation.archived.list": shortRetrySafe,
  "activity.detail.read": shortRetrySafe,
  "conversation.context.agent.source.load": shortRetrySafe,
  "conversation.context.load": shortRetrySafe,
  "conversation.context.remove": shortMutation,
  "conversation.context.source.load": shortRetrySafe,
  "conversation.delete": gitMutation,
  "conversation.group.context.get": shortRetrySafe,
  "conversation.group.context.save": shortMutation,
  "conversation.group.context.draft": shortRetrySafe,
  "conversation.group.dissolve": shortMutation,
  "conversation.group.move": shortMutation,
  "conversation.group.rename": shortMutation,
  "conversation.group.restore": shortMutation,
  "conversation.group.set": shortMutation,
  "conversation.detail.load": {
    timeoutMs: CONVERSATION_DETAIL_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "rejected",
  },
  "conversation.detail.subscription": shortRetrySafe,
  "conversation.messages.search": shortRetrySafe,
  "conversation.messages.search.cancel": shortRetrySafe,
  "conversation.message.reveal": shortRetrySafe,
  "conversation.select": shortMutation,
  "conversation.selection.change": shortMutation,
  "conversation.selection.restore": shortMutation,
  "conversation.settle": shortMutation,
  "conversation.settled.restore": shortMutation,
  "conversation.unarchive": shortMutation,
  "conversation.unsettle": shortMutation,
  "conversation.update": shortMutation,
  "conversation.erp-builds.get": shortRetrySafe,
  "conversation.erp-builds.set": shortMutation,
  "daily.work.get": shortRetrySafe,
  "duo.acknowledge": duoCancellation,
  "duo.comparison.cancel": duoCancellation,
  "duo.comparison.retry": shortMutation,
  "duo.cancel": duoCancellation,
  "duo.dispatch": {
    timeoutMs: DUO_DISPATCH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "duo.pending": shortRetrySafe,
  "duo.prepare": gitMutation,
  "duo.status": shortRetrySafe,
  "git.branch.create": gitMutation,
  "git.branch.switch": gitMutation,
  "git.branches": gitRead,
  "git.commit": gitMutation,
  "git.diff": gitRead,
  "git.pr.open": gitMutation,
  "git.pr.prepare": gitRead,
  "git.pr.confidence": gitRead,
  "git.log": gitRead,
  "git.commit.show": gitRead,
  "git.blame": gitRead,
  "git.pr.create": gitMutation,
  "git.fetch": gitMutation,
  "git.pull": gitMutation,
  "git.push": gitMutation,
  "git.refresh": {
    timeoutMs: GIT_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "rejected",
  },
  "git.selection.inspect": gitMutation,
  "git.selection.revert": gitMutation,
  "git.selection.undo": gitMutation,
  "git.stage": gitMutation,
  "git.unstage": gitMutation,
  "git.turn.compare": gitRead,
  "git.turn.diff": shortRetrySafe,
  "git.workspace.diff": gitRead,
  "git.workspace.refresh": {
    timeoutMs: WORKSPACE_GIT_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "rejected",
  },
  "message.send": {
    // The server enforces one aggregate preparation deadline before it can
    // queue a turn. Keep the socket pending through that boundary and its
    // bounded rollback/attachment cleanup so a retry cannot duplicate work.
    timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "project.action.run": shortMutation,
  "project.actions": shortRetrySafe,
  "project.create": longMutation,
  "project.ensure-scratch": longMutation,
  "project.remove": shortMutation,
  "project.select": shortMutation,
  "project.update": shortMutation,
  "conversation.mark-unread": shortMutation,
  "conversation.regenerate-title": shortMutation,
  "custom-agent.create": shortMutation,
  "custom-agent.delete": shortMutation,
  "custom-agent.duplicate": shortMutation,
  "custom-agent.reorder": shortMutation,
  "custom-agent.update": shortMutation,
  "secret-request.decline": shortMutation,
  "secret-request.revoke": shortMutation,
  "secret-request.list": shortRetrySafe,
  "project-profile.create": shortMutation,
  "project-profile.delete": shortMutation,
  "project-profile.move": shortMutation,
  "project-profile.project.add": shortMutation,
  "project-profile.project.remove": shortMutation,
  "project-profile.update": shortMutation,
  "prompt-preset.create": shortMutation,
  "prompt-preset.delete": shortMutation,
  "prompt-preset.duplicate": shortMutation,
  "prompt-preset.reorder": shortMutation,
  "prompt-preset.update": shortMutation,
  "provider.auth.start": shortMutation,
  "provider.cursor-sdk.status": { timeoutMs: PROVIDER_REFRESH_REQUEST_TIMEOUT_MS, timeoutDelivery: "rejected" },
  "provider.cursor-sdk.models": { timeoutMs: PROVIDER_REFRESH_REQUEST_TIMEOUT_MS, timeoutDelivery: "rejected" },
  "provider.cursor-sdk.login": shortMutation,
  "provider.cursor-sdk.login.cancel": shortMutation,
  "provider.maintenance.cancel": shortMutation,
  "provider.maintenance.refresh": {
    timeoutMs: PROVIDER_MAINTENANCE_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "rejected",
  },
  "provider.maintenance.update": {
    timeoutMs: PROVIDER_MAINTENANCE_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "provider.refresh": {
    timeoutMs: PROVIDER_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "rejected",
  },
  "review.note.create": shortMutation,
  "review.note.delete": shortMutation,
  "review.note.update": shortMutation,
  "review.selection.ask": reviewOperation,
  "review.selection.cancel": shortMutation,
  "review.selection.revise": reviewOperation,
  "review.state.set": shortMutation,
  "support.report.get": shortMutation,
  "support.report.github": shortRetrySafe,
  "support.report.prepare": shortMutation,
  "support.report.edit": shortMutation,
  "support.report.submit": reviewOperation,
  "support.report.reconcile": reviewOperation,
  "support.report.retire": shortMutation,
  "review.summary.cancel": shortMutation,
  "review.summary.generate": reviewOperation,
  "attachment.storage.get": shortMutation,
  "attachment.storage.cleanup": { timeoutMs: 60_000, timeoutDelivery: "ambiguous" },
  "database.storage.get": shortRetrySafe,
  "database.storage.compact": { timeoutMs: 300_000, timeoutDelivery: "ambiguous" },
  "settings.default-model.set": shortMutation,
  "settings.restore-defaults": {
    timeoutMs: PROVIDER_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "settings.update": {
    timeoutMs: PROVIDER_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "terminal.close": shortMutation,
  "terminal.attach": shortMutation,
  "terminal.create": shortMutation,
  "terminal.detach": shortMutation,
  "terminal.input": shortMutation,
  "terminal.provider.resume": {
    timeoutMs: PROVIDER_REFRESH_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "terminal.resize": shortMutation,
  "library.category.create": shortMutation,
  "library.category.rename": shortMutation,
  "library.category.delete": shortMutation,
  "library.answer.save": shortMutation,
  "library.answer.update": shortMutation,
  "library.answer.remove": shortMutation,
  "library.pages.list": shortRetrySafe,
  "todo.clearDone": shortMutation,
  "todo.create": shortMutation,
  "todo.delete": shortMutation,
  "todo.start": gitMutation,
  "todo.update": shortMutation,
  "scheduled-task.list": shortRetrySafe,
  "scheduled-task.create": shortMutation,
  "scheduled-task.update": shortMutation,
  "scheduled-task.delete": shortMutation,
  "scheduled-task.run-now": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "updates.finish": shortMutation,
  "updates.run": {
    timeoutMs: UPDATES_RUN_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "usage.limits.get": { timeoutMs: 60000, timeoutDelivery: "rejected" },
  "usage.source.save": shortMutation,
  "usage.source.remove": shortMutation,
  "usage.reset.prepare": shortRetrySafe,
  "usage.reset.confirm": { timeoutMs: 60000, timeoutDelivery: "ambiguous" },
  "usage.dashboard.get": shortRetrySafe,
  "watcher.attach": gitMutation,
  "watcher.update": shortMutation,
  "watcher.pause": shortMutation,
  "watcher.resume": shortMutation,
  "watcher.wake": shortMutation,
  "watcher.review": shortMutation,
  "watcher.detach": shortMutation,
  "watcher.feed.get": shortRetrySafe,
  "watcher.note.deliver": { timeoutMs: MESSAGE_SEND_REQUEST_TIMEOUT_MS, timeoutDelivery: "ambiguous" },
  "watcher.note.dismiss": shortMutation,
  "workspace.entries": workspaceEntryRead,
  "workspace.search.content": workspaceEntryRead,
  "workspace.file.read": workspaceFileRead,
  "workspace.path.resolve": shortRetrySafe,
  "workspace.file.write": {
    timeoutMs: WORKSPACE_FILE_MUTATION_REQUEST_TIMEOUT_MS,
    timeoutDelivery: "ambiguous",
  },
  "worktree.list": gitRead,
  "worktree.remove": gitMutation,
  "worktree.prune": gitMutation,
} as const satisfies Readonly<
  Record<SupportedClientCommandType, RuntimeCommandPolicy>
>;

export function runtimeCommandPolicy(
  type: SupportedClientCommandType,
): RuntimeCommandPolicy {
  return RUNTIME_COMMAND_POLICIES[type];
}

const WORKSPACE_GIT_COMPLETION_PUBLICATIONS = new Set<ClientCommand["type"]>([
  "git.branch.create",
  "git.branch.switch",
  "git.commit",
  "git.pr.open",
  "git.pr.create",
  "git.fetch",
  "git.pull",
  "git.push",
  "git.selection.revert",
  "git.selection.undo",
  "git.stage",
  "git.unstage",
]);

export function publishesWorkspaceGitCompletion(
  type: ClientCommand["type"],
): boolean {
  return WORKSPACE_GIT_COMPLETION_PUBLICATIONS.has(type);
}
