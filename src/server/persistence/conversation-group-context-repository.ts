import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import { GROUP_CONTEXT_MEMBERS_MAX, GROUP_DRAFT_LIMIT, groupContextText, sameGroupIdentity } from "../../shared/conversation-group-context";
import {
  groupContextDraftSchema,
  groupContextReadSchema,
  groupContextResultSchema,
  groupContextSaveSchema,
  type GroupContext,
  type GroupContextDraft,
  type GroupContextDraftResult,
  type GroupContextRead,
  type GroupContextSave,
} from "../../shared/conversation-group-context-schemas";
import { providerNativeBackendProfile, providerNativeHarnessId } from "../../shared/model-route-policy";
import { parseCachedModelSelectionJson } from "./codec-parse-cache";
import { listedConversationSql } from "./conversation-lineage";
import type { ConversationRow } from "./rows";
import { cachedStatement } from "./statement-cache";

export class GroupContextRefusal extends Error {}

const STALE = "The group, brief or account changed. Reload the group brief before continuing.";

interface MemberRow extends Pick<ConversationRow, "id" | "project_id" | "provider_id" | "model_selection_json"> {
  group_name: string;
  owner: string | null;
  branch: string | null;
  pull_request_url: string | null;
  workspace_branch: string | null;
  worktree_path: string | null;
  project_path: string;
  project_name: string;
  title: string;
  profile_version: string | null;
}

export class ConversationGroupContextRepository {
  constructor(private readonly database: Database.Database) {}

  removalWouldLoseNotes(conversationId: string, groupId: string): boolean {
    return Boolean(cachedStatement(this.database, `
      SELECT 1 FROM conversation_group_contexts g WHERE g.group_id = ? AND (
        EXISTS (SELECT 1 FROM conversation_group_assignments WHERE conversation_id = ?)
        OR ((g.brief <> '' OR g.decisions <> '')
          AND NOT EXISTS (SELECT 1 FROM conversations WHERE group_id = g.group_id AND id <> ?))
      )
    `).get(groupId, conversationId, conversationId));
  }

  get(input: GroupContextRead): GroupContext {
    const parsed = groupContextReadSchema.safeParse(input);
    if (!parsed.success) throw new GroupContextRefusal(STALE);
    return this.database.transaction(() => this.read(parsed.data))();
  }

  save(input: GroupContextSave): GroupContext {
    const parsed = groupContextSaveSchema.safeParse(input);
    if (!parsed.success) throw new GroupContextRefusal("Check the group notes, branches and GitHub pull request links.");
    const { groupId, brief, decisions, changes, expectedRevision } = parsed.data;
    return this.database.transaction(() => {
      const current = this.read(input);
      if (current.revision !== expectedRevision) throw new GroupContextRefusal(STALE);
      const members = new Map(current.members.map((member) => [member.conversationId, member.projectId]));
      const write = cachedStatement(this.database, `
        INSERT INTO conversation_group_assignments (conversation_id, group_id, owner, branch, pull_request_url)
          VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(conversation_id) DO UPDATE SET group_id = excluded.group_id, owner = excluded.owner,
          branch = excluded.branch, pull_request_url = excluded.pull_request_url
      `);
      const clear = cachedStatement(this.database, "DELETE FROM conversation_group_assignments WHERE conversation_id = ? AND group_id = ?");
      for (const { conversationId, projectId, owner, branch, pullRequestUrl } of changes) {
        if (members.get(conversationId) !== projectId) throw new GroupContextRefusal(STALE);
        if (!owner && !branch && !pullRequestUrl) clear.run(conversationId, groupId);
        else write.run(conversationId, groupId, owner, branch, pullRequestUrl);
      }
      cachedStatement(this.database, `
        UPDATE conversation_group_contexts SET brief = ?, decisions = ?, revision = lower(hex(randomblob(16)))
        WHERE group_id = ?
      `).run(brief, decisions, groupId);
      return this.read(input);
    })();
  }

  draft(input: GroupContextDraft): GroupContextDraftResult {
    const parsed = groupContextDraftSchema.safeParse(input);
    if (!parsed.success) throw new GroupContextRefusal("Choose what to include and confirm the destination first.");
    const { groupId, expectedRevision, target, selection } = parsed.data;
    return this.database.transaction((): GroupContextDraftResult => {
      const titles = selection.includeTitles ? new Map<string, string>() : undefined;
      const current = this.read(input, titles);
      if (current.revision !== expectedRevision || !current.members.some((member) => sameGroupIdentity(member, target))) {
        throw new GroupContextRefusal(STALE);
      }
      if (target.backendProfileId !== providerNativeBackendProfile(target.providerId).id) {
        const available = cachedStatement(this.database, `
          SELECT 1 FROM model_backend_profiles WHERE profile_id = ? AND harness_id = ? AND configuration_revision = ? AND enabled = 1
        `).get(target.backendProfileId, target.harnessId, target.backendConfigurationRevision);
        if (!available) throw new GroupContextRefusal("Check the destination chat’s account before adding these notes.");
      }
      const text = groupContextText(current, selection, (id) => titles?.get(id));
      if (!text) throw new GroupContextRefusal(STALE);
      if (text.length > GROUP_DRAFT_LIMIT) throw new GroupContextRefusal("Select fewer notes to fit in the draft.");
      return { kind: "conversation.group.context.draft", groupId, revision: current.revision, target, text };
    })();
  }

  private read({ groupId, conversationId, projectId }: GroupContextRead, titles?: Map<string, string>): GroupContext {
    const notes = cachedStatement(this.database, `
      SELECT revision, brief, decisions FROM conversation_group_contexts WHERE group_id = ?
    `).get(groupId) as { revision: string; brief: string; decisions: string } | undefined;
    if (!notes) throw new GroupContextRefusal(STALE);
    const members: GroupContext["members"] = [];
    const version = createHash("sha256").update(JSON.stringify([groupId, notes.revision, notes.brief, notes.decisions]));
    let name: string | undefined;
    const rows = cachedStatement(this.database, `
      SELECT c.id, c.project_id, c.provider_id, c.model_selection_json, c.group_name, c.title,
        c.branch AS workspace_branch, c.worktree_path, p.name AS project_name, p.normalized_path AS project_path,
        a.owner, a.branch, a.pull_request_url,
        json_array(b.harness_id, b.configuration_revision, b.enabled, b.credential_generation, b.endpoint_identity) AS profile_version
      FROM conversations c JOIN projects p ON p.id = c.project_id
      LEFT JOIN conversation_group_assignments a ON a.group_id = c.group_id AND a.conversation_id = c.id
      LEFT JOIN model_backend_profiles b ON b.profile_id =
        CASE WHEN json_valid(c.model_selection_json) THEN json_extract(c.model_selection_json, '$.backendProfileId') END
      WHERE c.group_id = ? AND c.archived_at IS NULL AND ${listedConversationSql("c")}
        AND NOT EXISTS (SELECT 1 FROM watcher_links w WHERE w.watcher_conversation_id = c.id AND w.status <> 'detached')
      ORDER BY c.group_order, c.created_at, c.id LIMIT ?
    `).iterate(groupId, GROUP_CONTEXT_MEMBERS_MAX + 1) as Iterable<MemberRow>;
    for (const row of rows) {
      if (members.length === GROUP_CONTEXT_MEMBERS_MAX) {
        throw new GroupContextRefusal(`Group briefs support up to ${GROUP_CONTEXT_MEMBERS_MAX} open chats.`);
      }
      const selection = row.model_selection_json === null ? null : parseCachedModelSelectionJson(row.model_selection_json);
      if (!selection && row.model_selection_json !== null) throw new GroupContextRefusal("Check the group’s chat accounts before continuing.");
      const native = providerNativeBackendProfile(row.provider_id);
      const member = {
        conversationId: row.id,
        projectId: row.project_id,
        providerId: row.provider_id,
        harnessId: selection?.harnessId ?? providerNativeHarnessId(row.provider_id),
        backendProfileId: selection?.backendProfileId ?? native.id,
        backendConfigurationRevision: selection?.backendConfigurationRevision ?? native.configurationRevision,
        owner: row.owner ?? "",
        branch: row.branch ?? "",
        pullRequestUrl: row.pull_request_url ?? "",
      };
      version.update(JSON.stringify([member, row.group_name, row.title, row.workspace_branch, row.worktree_path,
        row.project_name, row.project_path, row.profile_version]));
      titles?.set(row.id, row.title);
      members.push(member);
      name ??= row.group_name;
    }
    if (!members.some((item) => item.conversationId === conversationId && item.projectId === projectId)) {
      throw new GroupContextRefusal(STALE);
    }
    const result = groupContextResultSchema.safeParse({
      kind: "conversation.group.context", group: { id: groupId, name }, revision: version.digest("hex"),
      brief: notes.brief, decisions: notes.decisions, members,
    });
    if (!result.success) throw new GroupContextRefusal("The saved group brief could not be read safely.");
    return result.data;
  }
}
