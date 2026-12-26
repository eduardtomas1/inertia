import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type Database from "better-sqlite3";

import type { ChatAttachment, Conversation, Project } from "../../shared/contracts";
import { MAX_PROJECT_PROFILES } from "../../shared/project-profiles";
import { normalizeIdentityPath } from "../project-identity";
import { ConversationGroupRepository } from "./conversation-group-repository";
import { recoveredConversationModel } from "./database-export";
import type { DatabaseRecoveryImportWriters } from "./database-recovery-store";
import { ProjectProfileRepository } from "./project-profile-repository";
import type { NewProjectOptions } from "./project-repository";
import type { NewConversationOptions } from "./types";

export interface RecoveryImportWriterContext {
  database: Database.Database;
  createProject(name: string, path: string, options?: NewProjectOptions): Project;
  createConversation(projectId: string, title: string, options: NewConversationOptions): Conversation;
  createRecoveredMessage(
    id: string,
    conversationId: string,
    content: string,
    role: "user" | "assistant" | "system",
    createdAt: string,
    attachments?: ChatAttachment[],
  ): void;
}

function isManagedRoot(root: string, dataDirectory: string): boolean {
  try {
    const metadata = lstatSync(root);
    return metadata.isDirectory()
      && !metadata.isSymbolicLink()
      && normalizeIdentityPath(realpathSync(root)) === normalizeIdentityPath(join(realpathSync(dataDirectory), "scratch"));
  } catch {
    return false;
  }
}

export function recoveryImportWriters(context: RecoveryImportWriterContext): DatabaseRecoveryImportWriters {
  const dataDirectory = dirname(resolve(context.database.name));
  const groups = new ConversationGroupRepository(context.database);
  const profiles = new ProjectProfileRepository(context.database);
  return {
    createProject: (project, path) =>
      context.createProject(project.name, path).id,
    scratchProject: () => {
      const existing = context.database.prepare(
        "SELECT id FROM projects WHERE workspace_kind = 'scratch'",
      ).get() as { id: string } | undefined;
      if (existing) return existing.id;
      const root = join(dataDirectory, "scratch");
      return context.createProject("No project", root, {
        workspaceKind: "scratch",
        activate: false,
        enroll: isManagedRoot(root, dataDirectory),
      }).id;
    },
    createConversation: (projectId, conversation, lineage) =>
      context.createConversation(projectId, conversation.title, {
        ...recoveredConversationModel(conversation),
        interactionMode: conversation.interactionMode,
        accessMode: "supervised",
        activate: false,
        ...(lineage ? { lineage } : {}),
      }).id,
    createMessage: (id, conversationId, message, attachments) => {
      context.createRecoveredMessage(
        id,
        conversationId,
        message.content,
        message.role,
        message.createdAt,
        attachments,
      );
    },
    placeInGroup: (roster) => { groups.restore(roster, null); },
    createProfiles: (drafts) => drafts
      .slice(0, MAX_PROJECT_PROFILES - profiles.list().length)
      .map((draft) => profiles.create(randomUUID(), draft).id),
    deleteProfiles: (profileIds) => {
      for (const { id } of profiles.list()) if (profileIds.includes(id)) profiles.delete(id);
    },
  };
}
