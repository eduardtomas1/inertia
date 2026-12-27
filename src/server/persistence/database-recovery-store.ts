import { createHash, randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import type Database from "better-sqlite3";

import type { ChatAttachment } from "../../shared/contracts";
import type { ConversationGroupRoster } from "../../shared/conversation-groups";
import type { ProjectProfileDraft } from "../../shared/project-profiles";
import {
  conversationFromRow,
  messageFromRow,
  projectFromRow,
} from "./codecs";
import {
  DATABASE_RECOVERY_BUNDLE_VERSION,
  DATABASE_RECOVERY_EXPORT_FORMAT,
  DATABASE_RECOVERY_EXPORT_MAX_CONVERSATIONS,
  DATABASE_RECOVERY_EXPORT_MAX_MESSAGES,
  DATABASE_RECOVERY_EXPORT_MAX_PROJECTS,
  DATABASE_RECOVERY_EXPORT_VERSION,
  type DatabaseRecoveryBundleExport,
  type DatabaseRecoveryExport,
  type DatabaseRecoveryImportResult,
  parseDatabaseRecoveryExport,
  serializeDatabaseRecoveryExport,
} from "./database-export";
import {
  prepareRecoveryImport,
  type PrepareRecoveryImportOptions,
} from "./database-recovery-import";
import { ProjectProfileRepository } from "./project-profile-repository";
import type { ConversationRow, MessageRow, ProjectRow } from "./rows";
import { MESSAGE_PROJECTION_COLUMNS } from "./stream-text-storage";
import type { NewConversationOptions } from "./types";
import { isStrictlyInside } from "../../node/path-containment";

type RecoveryProject = DatabaseRecoveryExport["projects"][number];
type RecoveryConversation = RecoveryProject["conversations"][number];
type RecoveryMessage = RecoveryConversation["messages"][number];

export interface RecoveryExportAttachmentReference {
  readonly projectIndex: number;
  readonly conversationIndex: number;
  readonly messageOrdinal: number;
  readonly messageId: string;
  readonly conversationId: string;
  readonly attachment: ChatAttachment;
}

export interface DatabaseRecoveryImportOptions {
  signal?: AbortSignal;
  operationId?: string;
  maxAttachments?: number;
  maxAttachmentBytes?: number;
  maxTotalAttachmentBytes?: number;
  operations?: PrepareRecoveryImportOptions["operations"] & {
    afterMessageCreate?: () => void;
    beforePublishAttachment?: (id: string) => void;
  };
}

export interface DatabaseRecoveryImportWriters {
  createProject(project: RecoveryProject, path: string): string;
  scratchProject(): string;
  createConversation(
    projectId: string,
    conversation: RecoveryConversation,
    lineage?: NewConversationOptions["lineage"],
  ): string;
  createMessage(
    id: string,
    conversationId: string,
    message: RecoveryMessage,
    attachments?: ChatAttachment[],
  ): void;
  placeInGroup(roster: ConversationGroupRoster): void;
  createProfiles(profiles: readonly ProjectProfileDraft[]): string[];
  deleteProfiles(profileIds: readonly string[]): void;
}

interface RecoveryImportConversationEntry {
  readonly projectIndex: number;
  readonly conversationIndex: number;
  readonly projectId: string;
  readonly conversation: RecoveryConversation;
}

function orderedRecoveryConversations(
  entries: readonly RecoveryImportConversationEntry[],
): Array<RecoveryImportConversationEntry & { readonly parentExportId: string | null }> {
  const byExportId = new Map<string, RecoveryImportConversationEntry>();
  const duplicateIds = new Set<string>();
  for (const entry of entries) {
    const exportId = "id" in entry.conversation ? entry.conversation.id : undefined;
    if (!exportId) continue;
    if (byExportId.has(exportId)) duplicateIds.add(exportId);
    else byExportId.set(exportId, entry);
  }
  for (const duplicateId of duplicateIds) byExportId.delete(duplicateId);

  const resolvedDepth = new Map<RecoveryImportConversationEntry, { depth: number; parentExportId: string | null }>();
  const visiting = new Set<RecoveryImportConversationEntry>();

  const resolveEntry = (
    entry: RecoveryImportConversationEntry,
  ): { depth: number; parentExportId: string | null } => {
    const cached = resolvedDepth.get(entry);
    if (cached) return cached;
    const relationship = "relationshipToParent" in entry.conversation
      ? entry.conversation.relationshipToParent
      : undefined;
    const parentId = "parentConversationId" in entry.conversation
      ? entry.conversation.parentConversationId
      : undefined;
    const parentEntry = relationship === "subagent" && parentId
      ? byExportId.get(parentId)
      : undefined;
    if (!parentEntry || parentEntry === entry || visiting.has(parentEntry)) {
      const topLevel = { depth: 0, parentExportId: null };
      resolvedDepth.set(entry, topLevel);
      return topLevel;
    }
    visiting.add(entry);
    const parentInfo = resolveEntry(parentEntry);
    visiting.delete(entry);
    const info = { depth: parentInfo.depth + 1, parentExportId: parentId! };
    resolvedDepth.set(entry, info);
    return info;
  };

  return entries
    .map((entry) => ({ entry, ...resolveEntry(entry) }))
    .sort((left, right) => (
      left.depth - right.depth
      || left.entry.projectIndex - right.entry.projectIndex
      || left.entry.conversationIndex - right.entry.conversationIndex
    ))
    .map(({ entry, parentExportId }) => ({ ...entry, parentExportId }));
}

class RecoveredGroups {
  private readonly rosters = new Map<string, ConversationGroupRoster>();

  add(conversationId: string, group: RecoveryConversation["group"]): void {
    if (!group) return;
    const roster = this.rosters.get(group.id)
      ?? { group: { id: randomUUID(), name: group.name }, members: [] };
    roster.members.push({ conversationId, order: group.order });
    this.rosters.set(group.id, roster);
  }

  list(): readonly ConversationGroupRoster[] {
    return [...this.rosters.values()];
  }
}

const RECOVERY_MESSAGE_ORDINAL_HEX_DIGITS = 5;

function recoveryMessageId(prefix: string, ordinal: number): string {
  return `${prefix}${ordinal.toString(16).padStart(
    RECOVERY_MESSAGE_ORDINAL_HEX_DIGITS,
    "0",
  )}`;
}

function verifyRecoveredProjectDirectory(path: string, root: string): string {
  const metadata = lstatSync(path);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error("The recovered project destination is not a local directory.");
  }
  const canonical = resolve(realpathSync(path));
  if (!isStrictlyInside(root, canonical)) {
    throw new Error("The recovered project destination escaped its authorized folder.");
  }
  return canonical;
}

export function snapshotRecoveryExportData(
  database: Database.Database,
  maxBytes: number,
  version: typeof DATABASE_RECOVERY_EXPORT_VERSION,
): {
  readonly exportData: DatabaseRecoveryExport;
  readonly attachmentReferences: readonly RecoveryExportAttachmentReference[];
};
export function snapshotRecoveryExportData(
  database: Database.Database,
  maxBytes: number,
  version: typeof DATABASE_RECOVERY_BUNDLE_VERSION,
): {
  readonly exportData: DatabaseRecoveryBundleExport;
  readonly attachmentReferences: readonly RecoveryExportAttachmentReference[];
};
export function snapshotRecoveryExportData(
  database: Database.Database,
  maxBytes: number,
  version: typeof DATABASE_RECOVERY_EXPORT_VERSION | typeof DATABASE_RECOVERY_BUNDLE_VERSION,
): {
  readonly exportData: DatabaseRecoveryExport | DatabaseRecoveryBundleExport;
  readonly attachmentReferences: readonly RecoveryExportAttachmentReference[];
} {
  if (database.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("The database has invalid relationships and cannot be exported safely.");
  }
  const counts = database.prepare(`
    SELECT
      (SELECT COUNT(*) FROM projects) AS projects,
      (SELECT COUNT(*) FROM conversations) AS conversations,
      (SELECT COUNT(*) FROM messages) AS messages,
      (SELECT COUNT(*) FROM project_profiles) AS profiles,
      (SELECT COUNT(*) FROM project_profile_projects) AS profileProjects
  `).get() as {
    projects: number;
    conversations: number;
    messages: number;
    profiles: number;
    profileProjects: number;
  };
  if (
    counts.projects > DATABASE_RECOVERY_EXPORT_MAX_PROJECTS
    || counts.conversations > DATABASE_RECOVERY_EXPORT_MAX_CONVERSATIONS
    || counts.messages > DATABASE_RECOVERY_EXPORT_MAX_MESSAGES
  ) {
    throw new Error("The recovery export contains too many records.");
  }
  let sourceBytes = 1_024
    + counts.projects * 256
    + counts.conversations * 384
    + counts.messages * 160
    + counts.profiles * 256
    + counts.profileProjects * 32;
  const sourceByteTotal = database.prepare(`
    SELECT COALESCE(SUM(bytes), 0) AS bytes FROM (
      SELECT
        length(CAST(name AS BLOB))
          + length(CAST(path AS BLOB))
          + 64 AS bytes
      FROM projects
      UNION ALL
      SELECT
        length(CAST(title AS BLOB))
          + length(CAST(provider_id AS BLOB))
          + length(CAST(model AS BLOB))
          + length(CAST(reasoning_effort AS BLOB))
          + length(CAST(interaction_mode AS BLOB))
          + length(CAST(access_mode AS BLOB))
          + COALESCE(length(CAST(group_id AS BLOB)) + length(CAST(group_name AS BLOB)) + 64, 0)
          + 64 AS bytes
      FROM conversations
      UNION ALL
      SELECT
        length(CAST(role AS BLOB))
          + length(CAST(content AS BLOB))
          + length(CAST(created_at AS BLOB))
          + 64 AS bytes
      FROM messages
      UNION ALL
      SELECT length(CAST(content AS BLOB)) AS bytes
      FROM message_content_chunks
      UNION ALL
      SELECT length(CAST(name AS BLOB)) + length(CAST(color AS BLOB)) AS bytes
      FROM project_profiles
    )
  `).get() as { bytes: unknown };
  if (
    typeof sourceByteTotal.bytes !== "number"
    || !Number.isSafeInteger(sourceByteTotal.bytes)
    || sourceByteTotal.bytes < 0
  ) {
    throw new Error("The recovery export size could not be bounded safely.");
  }
  sourceBytes += sourceByteTotal.bytes * 6;
  if (!Number.isSafeInteger(sourceBytes)) {
    throw new Error("The recovery export size could not be bounded safely.");
  }
  if (sourceBytes > maxBytes) {
    throw new Error("The recovery export exceeds its safe size limit.");
  }
  const rows = database.transaction(() => ({
    projects: database.prepare(
      "SELECT * FROM projects ORDER BY updated_at DESC, id ASC",
    ).all() as ProjectRow[],
    conversations: database.prepare(
      "SELECT * FROM conversations ORDER BY updated_at DESC, id ASC",
    ).all() as ConversationRow[],
    messages: database.prepare(`
      SELECT ${MESSAGE_PROJECTION_COLUMNS}
      FROM messages
      ORDER BY messages.created_at ASC, messages.id ASC
    `).all() as MessageRow[],
    profiles: new ProjectProfileRepository(database).list(),
  }))();
  const projects = rows.projects.map(projectFromRow);
  const conversations = rows.conversations.map(conversationFromRow);
  const messages = rows.messages.map(messageFromRow);
  const conversationsByProject = new Map<string, typeof conversations>();
  for (const conversation of conversations) {
    const grouped = conversationsByProject.get(conversation.projectId);
    if (grouped) grouped.push(conversation);
    else conversationsByProject.set(conversation.projectId, [conversation]);
  }
  const messagesByConversation = new Map<string, typeof messages>();
  for (const message of messages) {
    const grouped = messagesByConversation.get(message.conversationId);
    if (grouped) grouped.push(message);
    else messagesByConversation.set(message.conversationId, [message]);
  }
  if (
    projects.length !== counts.projects
    || conversations.length !== counts.conversations
    || messages.length !== counts.messages
    || [...conversationsByProject.values()].reduce(
      (total, group) => total + group.length,
      0,
    ) !== counts.conversations
    || [...messagesByConversation.values()].reduce(
      (total, group) => total + group.length,
      0,
    ) !== counts.messages
  ) {
    throw new Error("The database recovery export could not account for every record.");
  }
  let estimatedBytes = 1_024;
  const account = (value: unknown): void => {
    estimatedBytes += Buffer.byteLength(JSON.stringify(value), "utf8") + 64;
    if (estimatedBytes > maxBytes) {
      throw new Error("The recovery export exceeds its safe size limit.");
    }
  };
  const attachmentReferences: RecoveryExportAttachmentReference[] = [];
  const exportedProjects = projects.map((project, projectIndex) => {
    const scratch = project.workspaceKind === "scratch";
    account({ name: project.name, path: project.path });
    return {
      name: project.name,
      path: project.path,
      ...(scratch ? { workspaceKind: "scratch" as const } : {}),
      conversations: (conversationsByProject.get(project.id) ?? [])
        .map((conversation, conversationIndex) => {
          const exportedConversationHeader = {
            id: conversation.id,
            title: conversation.title,
            providerId: conversation.providerId,
            model: conversation.model,
            reasoningEffort: conversation.reasoningEffort,
            interactionMode: conversation.interactionMode,
            accessMode: conversation.accessMode,
            ...(conversation.parentConversationId !== null
              ? { parentConversationId: conversation.parentConversationId }
              : {}),
            ...(conversation.relationshipToParent !== null
              ? { relationshipToParent: conversation.relationshipToParent }
              : {}),
            ...(conversation.group ? { group: conversation.group } : {}),
          };
          account(exportedConversationHeader);
          return {
            ...exportedConversationHeader,
            messages: (messagesByConversation.get(conversation.id) ?? [])
              .map((message, ordinal) => {
                for (const attachment of message.attachments) {
                  attachmentReferences.push({
                    projectIndex,
                    conversationIndex,
                    messageOrdinal: ordinal,
                    messageId: message.id,
                    conversationId: conversation.id,
                    attachment,
                  });
                }
                const exportedMessage = {
                  role: message.role,
                  content: message.content,
                  createdAt: message.createdAt,
                  ordinal,
                };
                account(exportedMessage);
                return exportedMessage;
              }),
          };
        }),
    };
  });
  const projectIndexes = new Map(projects.map(({ id }, index) => [id, index]));
  const exportedProfiles = rows.profiles.map(({ name, color, projectIds }) => {
    const profile = { name, color, projects: projectIds.map((id) => projectIndexes.get(id)!) };
    account(profile);
    return profile;
  });
  return {
    exportData: {
      format: DATABASE_RECOVERY_EXPORT_FORMAT,
      version,
      exportedAt: new Date().toISOString(),
      projects: exportedProjects,
      profiles: exportedProfiles,
    },
    attachmentReferences,
  };
}

export function exportDatabaseRecoveryData(
  database: Database.Database,
  maxBytes: number,
): string {
  const { exportData } = snapshotRecoveryExportData(
    database,
    maxBytes,
    DATABASE_RECOVERY_EXPORT_VERSION,
  );
  return serializeDatabaseRecoveryExport(exportData);
}

export interface CommittedDatabaseRecoveryImport {
  readonly summary: DatabaseRecoveryImportResult;
  readonly createdProjectIds: readonly string[];
  readonly createdConversationIds: readonly string[];
  readonly createdProfileIds: readonly string[];
  readonly operationId: string;
  readonly placeholderProjectCount: number;
}

export async function importPreparedDatabaseRecovery(options: {
  readonly database: Database.Database;
  readonly recovery: DatabaseRecoveryExport;
  readonly digest: string;
  readonly resolvedRoot: string;
  readonly writers: DatabaseRecoveryImportWriters;
  readonly importOptions?: DatabaseRecoveryImportOptions;
  readonly attachmentsByMessageKey?: ReadonlyMap<string, ChatAttachment[]>;
}): Promise<CommittedDatabaseRecoveryImport> {
  const {
    database,
    recovery,
    digest,
    resolvedRoot,
    writers,
    importOptions = {},
    attachmentsByMessageKey,
  } = options;
  const existingReceipt = database.prepare(`
    SELECT projects, conversations, messages
    FROM recovery_import_receipts WHERE digest = ?
  `).get(digest) as {
    projects: number;
    conversations: number;
    messages: number;
  } | undefined;
  const operationId = importOptions.operationId ?? randomUUID();
  if (existingReceipt) {
    return {
      summary: { ...existingReceipt, alreadyImported: true },
      createdProjectIds: [],
      createdConversationIds: [],
      createdProfileIds: [],
      operationId,
      placeholderProjectCount: 0,
    };
  }
  const placeholderProjectCount = recovery.projects.filter(
    ({ workspaceKind }) => workspaceKind !== "scratch",
  ).length;
  const prepared = await prepareRecoveryImport({
    database,
    digest,
    authorizedRoot: resolvedRoot,
    projectCount: placeholderProjectCount,
    operationId,
    signal: importOptions.signal,
    operations: importOptions.operations,
  });
  try {
    return database.transaction(() => {
      const receipt = database.prepare(`
        SELECT projects, conversations, messages
        FROM recovery_import_receipts WHERE digest = ?
      `).get(digest) as {
        projects: number;
        conversations: number;
        messages: number;
      } | undefined;
      if (receipt) {
        throw new Error("The recovery import completed concurrently.");
      }
      prepared.publish();
      const active = database.prepare(`
        SELECT active_project_id, active_conversation_id
        FROM app_state WHERE id = 1
      `).get() as {
        active_project_id: string | null;
        active_conversation_id: string | null;
      };
      const projectIds: string[] = [];
      const createdProjectIds: string[] = [];
      const createdConversationIds: string[] = [];
      let conversationCount = 0;
      let messageCount = 0;
      let placeholderIndex = 0;
      const conversationEntries: RecoveryImportConversationEntry[] = [];
      for (const [projectIndex, importedProject] of recovery.projects.entries()) {
        const scratch = importedProject.workspaceKind === "scratch";
        const projectId = scratch
          ? writers.scratchProject()
          : writers.createProject(importedProject, verifyRecoveredProjectDirectory(
            prepared.projectPath(placeholderIndex++),
            resolvedRoot,
          ));
        projectIds.push(projectId);
        if (!scratch) createdProjectIds.push(projectId);
        for (const [conversationIndex, importedConversation] of importedProject.conversations.entries()) {
          conversationEntries.push({
            projectIndex,
            conversationIndex,
            projectId,
            conversation: importedConversation,
          });
        }
      }
      const importedIdByExportId = new Map<string, string>();
      const groups = new RecoveredGroups();
      for (const entry of orderedRecoveryConversations(conversationEntries)) {
        const mappedParentId = entry.parentExportId
          ? importedIdByExportId.get(entry.parentExportId)
          : undefined;
        if (!mappedParentId && "relationshipToParent" in entry.conversation
          && entry.conversation.relationshipToParent === "subagent") continue;
        const lineage = mappedParentId
          ? { parentConversationId: mappedParentId, relationshipToParent: "subagent" as const }
          : undefined;
        const conversationId = writers.createConversation(
          entry.projectId,
          entry.conversation,
          lineage,
        );
        const exportId = "id" in entry.conversation ? entry.conversation.id : undefined;
        if (exportId) importedIdByExportId.set(exportId, conversationId);
        createdConversationIds.push(conversationId);
        groups.add(conversationId, entry.conversation.group);
        conversationCount += 1;
        const messageIdPrefix = randomUUID().slice(
          0,
          -RECOVERY_MESSAGE_ORDINAL_HEX_DIGITS,
        );
        for (const importedMessage of entry.conversation.messages) {
          const messageAttachments = attachmentsByMessageKey?.get(
            `${entry.projectIndex}:${entry.conversationIndex}:${importedMessage.ordinal}`,
          );
          writers.createMessage(
            recoveryMessageId(messageIdPrefix, importedMessage.ordinal),
            conversationId,
            importedMessage,
            messageAttachments,
          );
          messageCount += 1;
          importOptions.operations?.afterMessageCreate?.();
        }
      }
      for (const roster of groups.list()) writers.placeInGroup(roster);
      const createdProfileIds = writers.createProfiles(recovery.profiles.map(({ name, color, projects }) => ({
        name,
        color,
        projectIds: [...new Set(projects.map((index) => projectIds[index]!))],
      })));
      const skippedProfiles = recovery.profiles.length - createdProfileIds.length;
      database.prepare(`
        UPDATE app_state
        SET active_project_id = ?, active_conversation_id = ?
        WHERE id = 1
      `).run(active.active_project_id, active.active_conversation_id);
      const summary = {
        projects: recovery.projects.length,
        conversations: conversationCount,
        messages: messageCount,
        alreadyImported: false,
        ...(skippedProfiles > 0 ? { skippedProfiles } : {}),
      };
      if (database.prepare("PRAGMA foreign_key_check").get()) {
        throw new Error("The database has invalid relationships and cannot import recovery data safely.");
      }
      database.prepare(`
        INSERT INTO recovery_import_receipts (
          digest, projects, conversations, messages, imported_at
        ) VALUES (?, ?, ?, ?, ?)
      `).run(
        digest,
        summary.projects,
        summary.conversations,
        summary.messages,
        new Date().toISOString(),
      );
      prepared.complete();
      return {
        summary,
        createdProjectIds,
        createdConversationIds,
        createdProfileIds,
        operationId,
        placeholderProjectCount,
      };
    })();
  } catch (error) {
    try {
      prepared.abort();
    } catch (cleanupError) {
      const detail = error instanceof Error ? error.message : "Recovery import failed.";
      throw new AggregateError(
        [error, cleanupError],
        `${detail} The incomplete import still requires startup reconciliation.`,
        { cause: error },
      );
    }
    throw error;
  }
}

export async function importDatabaseRecoveryData(
  database: Database.Database,
  serialized: string,
  authorizedRoot: string,
  writers: DatabaseRecoveryImportWriters,
  options: DatabaseRecoveryImportOptions = {},
): Promise<DatabaseRecoveryImportResult> {
  if (!isAbsolute(authorizedRoot) || authorizedRoot.includes("\0")) {
    throw new Error("The recovery import destination is invalid.");
  }
  const rootMetadata = lstatSync(authorizedRoot);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) {
    throw new Error("The recovery import destination is not a local directory.");
  }
  const resolvedRoot = resolve(realpathSync(authorizedRoot));
  const recovery = parseDatabaseRecoveryExport(serialized);
  const digest = createHash("sha256")
    .update(serialized, "utf8")
    .update("\0", "utf8")
    .update(resolvedRoot, "utf8")
    .digest("hex");
  const committed = await importPreparedDatabaseRecovery({
    database,
    recovery,
    digest,
    resolvedRoot,
    writers,
    importOptions: options,
  });
  return committed.summary;
}
