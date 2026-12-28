import type Database from "better-sqlite3";

import {
  compareConversationGroupNames,
  sameConversationGroupName,
  type ConversationGroup,
  type ConversationGroupMembership,
  type ConversationGroupRoster,
  type ConversationGroupSnooze,
} from "../../shared/conversation-groups";
import { conversationGroupSchema } from "../../shared/conversation-group-schemas";
import type { ConversationSelectionAnchor } from "../../shared/conversation-selection";
import { ConversationGroupContextRepository } from "./conversation-group-context-repository";
import { ConversationGroupContextUndo } from "./conversation-group-context-undo";
import { requireRow } from "./required-row";
import type { ConversationRow } from "./rows";
import { cachedStatement } from "./statement-cache";

export class ConversationGroupRefusal extends Error {}

const WATCHER_GROUP_REFUSAL = "A watcher stays with the chat it watches. Choose Stop watching first, then add it to a group.";

export interface SetConversationGroupInput {
  conversationId: string;
  group: ConversationGroup | null;
  expectedGroupId?: string | null;
  beforeConversationId?: string | null;
  now?: string;
}

export interface ConversationGroupWrite {
  changed: string[];
  snoozed: ConversationGroupSnooze | null;
  previous: ConversationGroupRoster | null;
  current: ConversationGroup | null;
}

const UNCHANGED: ConversationGroupWrite = { changed: [], snoozed: null, previous: null, current: null };

interface MemberRow {
  id: string;
  group_order: number;
  archived_at: string | null;
}

export function conversationGroupOrderAt(orders: readonly number[], index: number): number | null {
  const previous = orders[index - 1];
  const next = orders[index];
  if (previous === undefined && next === undefined) return 1;
  if (previous === undefined) return next! - 1;
  if (next === undefined) return previous + 1;
  const middle = previous + (next - previous) / 2;
  return middle > previous && middle < next ? middle : null;
}

function ownPlace(row: ConversationRow): ConversationGroupRoster | null {
  return row.group_id && row.group_name && row.group_order !== null && row.group_order !== undefined
    ? { group: { id: row.group_id, name: row.group_name }, members: [{ conversationId: row.id, order: row.group_order }] }
    : null;
}

export class ConversationGroupRepository {
  readonly context: ConversationGroupContextRepository;
  readonly contextUndo: ConversationGroupContextUndo;

  constructor(private readonly database: Database.Database) {
    this.context = new ConversationGroupContextRepository(database);
    this.contextUndo = new ConversationGroupContextUndo(database);
  }

  set(input: SetConversationGroupInput, source: "sidebar" | "agent" = "sidebar"): ConversationGroupWrite {
    const group = input.group === null ? null : conversationGroupSchema.parse(input.group);
    return this.database.transaction((): ConversationGroupWrite => {
      const current = this.shareable(input.conversationId);
      const currentGroupId = current.group_id ?? null;
      if (input.expectedGroupId !== undefined && input.expectedGroupId !== currentGroupId) {
        throw new ConversationGroupRefusal(
          currentGroupId === null
            ? "That chat is no longer in a group."
            : "That chat is in a different group now.",
        );
      }
      if (group === null) {
        if (currentGroupId === null) return UNCHANGED;
        if (source === "agent" && this.context.removalWouldLoseNotes(current.id, currentGroupId)) {
          throw new ConversationGroupRefusal("This change needs to be made in the sidebar to protect saved group notes.");
        }
        return this.rememberMove([current.id], null, () => {
          this.clear([current.id]);
          return { changed: [current.id], snoozed: null, previous: ownPlace(current), current: null };
        });
      }
      if (currentGroupId === group.id && input.beforeConversationId === undefined) return UNCHANGED;
      this.refuseWatcher(current.id);
      const move = () => this.move(current, this.stored(group), input.beforeConversationId ?? null, input.now);
      return !currentGroupId || currentGroupId === group.id ? move() : this.rememberMove([current.id], group.id, move);
    })();
  }

  moveAll(
    conversationIds: readonly string[],
    requested: ConversationGroup | null,
    anchor: ConversationSelectionAnchor | null,
    now = new Date().toISOString(),
  ): { changed: string[]; snoozedWithGroup: string | null } {
    return this.database.transaction(() => {
      const rows = conversationIds.map((id) => this.shareable(id));
      if (requested === null) {
        const changed = rows.filter(({ group_id }) => group_id).map(({ id }) => id);
        this.clear(changed);
        return { changed, snoozedWithGroup: null };
      }
      const group = this.stored(conversationGroupSchema.parse(requested));
      for (const { id } of rows) this.refuseWatcher(id);
      const wakeTime = this.wakeTime(group.id, null, now);
      const beforeConversationId = this.anchoredPlace(group.id, conversationIds, anchor);
      const changed = new Set(rows.flatMap(({ id }) => this.place(id, group, beforeConversationId)));
      const snoozed = wakeTime === null
        ? []
        : rows.filter((row) => row.group_id !== group.id && this.snoozeJoining(row, wakeTime));
      return { changed: [...changed], snoozedWithGroup: snoozed.length > 0 ? wakeTime : null };
    })();
  }

  putBack(conversationId: string, membership: ConversationGroupMembership | null): void {
    if (membership === null) {
      this.clear([conversationId]);
      return;
    }
    const { id, name } = this.stored(conversationGroupSchema.parse({ id: membership.id, name: membership.name }));
    cachedStatement(this.database, "UPDATE conversations SET group_id = ?, group_name = ?, group_order = ? WHERE id = ?")
      .run(id, name, membership.order, conversationId);
  }

  find(groupId: string): ConversationGroup | null {
    const name = cachedStatement(this.database, `
      SELECT group_name FROM conversations WHERE group_id = ? ORDER BY group_order ASC, created_at ASC, id ASC LIMIT 1
    `).pluck().get(groupId) as string | undefined;
    return name === undefined ? null : { id: groupId, name };
  }

  existsOnlyOutside(groupId: string, projectId: string): boolean {
    const projects = cachedStatement(this.database, "SELECT DISTINCT project_id FROM conversations WHERE group_id = ?")
      .pluck().all(groupId) as string[];
    return projects.length > 0 && !projects.includes(projectId);
  }

  stored(group: ConversationGroup): ConversationGroup {
    return this.find(group.id) ?? group;
  }

  attachCreated(conversationId: string, group: ConversationGroup): string[] {
    const requested = conversationGroupSchema.parse(group);
    return this.database.transaction((): string[] => {
      const { id } = this.shareable(conversationId);
      this.refuseWatcher(id);
      return this.place(id, this.stored(requested), null);
    })();
  }

  rename(groupId: string, name: string, now?: string): ConversationGroupWrite {
    const group = conversationGroupSchema.parse({ id: groupId, name });
    return this.database.transaction((): ConversationGroupWrite => {
      const previous = this.roster(group.id);
      const members = this.members(group.id);
      const [listed, ...others] = members.filter(({ archived_at }) => archived_at === null);
      const namesake = listed && others.length === 0 ? this.openNamesake(group) : null;
      if (!listed || !namesake) {
        const changed = this.renameMembers(group.id, group.name);
        return changed.length === 0 ? UNCHANGED : { changed, snoozed: null, previous, current: group };
      }
      return this.rememberMove(members.map(({ id }) => id), namesake.id, () => {
        const { changed, snoozed } = this.move(this.require(listed.id), namesake, null, now);
        const followed = members
          .filter(({ archived_at }) => archived_at !== null)
          .flatMap(({ id }) => this.place(id, namesake, null));
        return { changed: [...new Set([...changed, ...followed])], snoozed, previous, current: namesake };
      });
    })();
  }

  dissolve(groupId: string): ConversationGroupWrite {
    return this.database.transaction((): ConversationGroupWrite => {
      const previous = this.roster(groupId);
      if (!previous) return UNCHANGED;
      const changed = previous.members.map(({ conversationId }) => conversationId);
      return this.rememberMove(changed, null, () => {
        this.clear(changed);
        return { changed, snoozed: null, previous, current: null };
      });
    })();
  }

  private rememberMove(ids: string[], destination: string | null, move: () => ConversationGroupWrite): ConversationGroupWrite {
    const snapshot = this.contextUndo.capture(ids, destination);
    const result = move();
    if (result.previous) Object.assign(result.previous, this.contextUndo.remember(snapshot));
    return result;
  }

  restore({ group, members, contextUndoId }: ConversationGroupRoster, leavingGroupId: string | null): ConversationGroupWrite {
    const { id, name } = conversationGroupSchema.parse(group);
    return this.database.transaction((): ConversationGroupWrite => this.contextUndo.restore(contextUndoId, () => {
      const inPlace = id === leavingGroupId;
      const current = inPlace ? { id, name } : this.stored({ id, name });
      const renamed = inPlace ? this.renameMembers(id, name) : [];
      const restore = cachedStatement(this.database, `
        UPDATE conversations SET group_id = ?, group_name = ?, group_order = ? WHERE id = ? AND group_id IS ?
      `);
      const placed = members
        .filter(({ conversationId, order }) => (
          restore.run(current.id, current.name, order, conversationId, leavingGroupId).changes > 0
        ))
        .map(({ conversationId }) => conversationId);
      const changed = [...new Set([...renamed, ...placed])];
      return changed.length === 0 ? UNCHANGED : { changed, snoozed: null, previous: null, current };
    }))();
  }

  step(conversationId: string, offset: -1 | 1, amongConversationIds: readonly string[]): ConversationGroupWrite {
    return this.database.transaction((): ConversationGroupWrite => {
      const current = this.require(conversationId);
      if (!current.group_id || !current.group_name) return UNCHANGED;
      const among = new Set([...amongConversationIds, conversationId]);
      const members = this.members(current.group_id).map(({ id }) => id);
      const listed = members.filter((id) => among.has(id));
      const neighbour = listed[listed.indexOf(conversationId) + offset];
      if (neighbour === undefined) return UNCHANGED;
      const others = members.filter((id) => id !== conversationId);
      const before = offset < 0 ? neighbour : others[others.indexOf(neighbour) + 1] ?? null;
      const group = { id: current.group_id, name: current.group_name };
      return {
        changed: this.place(conversationId, group, before),
        snoozed: null,
        previous: ownPlace(current),
        current: group,
      };
    })();
  }

  joinSourceGroup(sourceId: string, startedId: string): string[] {
    return this.database.transaction((): string[] => {
      const source = this.require(sourceId);
      const started = this.require(startedId);
      if (
        source.relationship_to_parent === "subagent"
        || started.relationship_to_parent === "subagent"
        || started.group_id
        || !source.group_id
        || !source.group_name
      ) return [];
      return this.place(started.id, { id: source.group_id, name: source.group_name }, null);
    })();
  }

  private openNamesake(group: ConversationGroup): ConversationGroup | null {
    const open = cachedStatement(this.database, `
      SELECT DISTINCT group_id AS id, group_name AS name FROM conversations
      WHERE group_id IS NOT NULL AND group_id <> ? AND archived_at IS NULL AND settled_at IS NULL
    `).all(group.id) as ConversationGroup[];
    return open
      .filter(({ name }) => sameConversationGroupName(name, group.name))
      .sort((left, right) => compareConversationGroupNames(left.name, right.name) || (left.id < right.id ? -1 : 1))[0]
      ?? null;
  }

  private move(
    current: ConversationRow,
    group: ConversationGroup,
    beforeConversationId: string | null,
    now = new Date().toISOString(),
  ): ConversationGroupWrite {
    const changed = this.place(current.id, group, beforeConversationId);
    const wakeTime = current.group_id === group.id ? null : this.wakeTime(group.id, current.id, now);
    const until = wakeTime !== null && this.snoozeJoining(current, wakeTime) ? wakeTime : null;
    return {
      changed,
      snoozed: until === null ? null : { conversationId: current.id, groupId: group.id, until },
      previous: ownPlace(current),
      current: group,
    };
  }

  private require(conversationId: string): ConversationRow {
    return requireRow(this.database, "conversations", conversationId, "Conversation not found.");
  }

  private shareable(conversationId: string): ConversationRow {
    const row = this.require(conversationId);
    if (row.relationship_to_parent === "subagent") {
      throw new Error("Sub-agent chats stay under their parent chat and cannot join a group.");
    }
    return row;
  }

  private refuseWatcher(conversationId: string): void {
    const watching = cachedStatement(this.database, `
      SELECT 1 FROM watcher_links WHERE watcher_conversation_id = ? AND status <> 'detached'
    `).get(conversationId);
    if (watching) throw new ConversationGroupRefusal(WATCHER_GROUP_REFUSAL);
  }

  private members(groupId: string, exceptId: string | null = null): MemberRow[] {
    return cachedStatement(this.database, `
      SELECT id, group_order, archived_at FROM conversations
      WHERE group_id = ? AND id IS NOT ?
      ORDER BY group_order ASC, created_at ASC, id ASC
    `).all(groupId, exceptId) as MemberRow[];
  }

  private roster(groupId: string): ConversationGroupRoster | null {
    const group = this.find(groupId);
    return group && {
      group,
      members: this.members(groupId).map(({ id, group_order }) => ({ conversationId: id, order: group_order })),
    };
  }

  private renameMembers(groupId: string, name: string): string[] {
    const stale = cachedStatement(this.database, `
      SELECT id FROM conversations WHERE group_id = ? AND group_name <> ?
    `).pluck().all(groupId, name) as string[];
    if (stale.length > 0) {
      cachedStatement(this.database, "UPDATE conversations SET group_name = ? WHERE group_id = ?")
        .run(name, groupId);
    }
    return stale;
  }

  private clear(conversationIds: readonly string[]): void {
    const clear = cachedStatement(this.database, `
      UPDATE conversations SET group_id = NULL, group_name = NULL, group_order = NULL WHERE id = ?
    `);
    for (const id of conversationIds) clear.run(id);
  }

  private anchoredPlace(
    groupId: string,
    movingIds: readonly string[],
    anchor: ConversationSelectionAnchor | null,
  ): string | null {
    if (anchor === null || anchor.side === "before") return anchor?.conversationId ?? null;
    const moving = new Set(movingIds);
    const staying = this.members(groupId).filter(({ id }) => !moving.has(id));
    const index = staying.findIndex(({ id }) => id === anchor.conversationId);
    return index < 0 ? null : staying[index + 1]?.id ?? null;
  }

  private place(conversationId: string, group: ConversationGroup, beforeConversationId: string | null): string[] {
    const others = this.members(group.id, conversationId);
    const anchor = beforeConversationId === null
      ? -1
      : others.findIndex(({ id }) => id === beforeConversationId);
    const index = anchor < 0 ? others.length : anchor;
    const write = cachedStatement(this.database, `
      UPDATE conversations SET group_id = ?, group_name = ?, group_order = ? WHERE id = ?
    `);
    const order = conversationGroupOrderAt(others.map(({ group_order }) => group_order), index);
    if (order !== null) {
      write.run(group.id, group.name, order, conversationId);
      return [conversationId];
    }
    const ordered = [...others.slice(0, index).map(({ id }) => id), conversationId, ...others.slice(index).map(({ id }) => id)];
    ordered.forEach((id, position) => write.run(group.id, group.name, position + 1, id));
    return ordered;
  }

  private wakeTime(groupId: string, exceptId: string | null, now: string): string | null {
    const open = cachedStatement(this.database, `
      SELECT snoozed_until, COALESCE((
        SELECT status IN ('running', 'waiting')
          OR (status = 'failed' AND attention_state NOT IN ('acknowledged', 'dismissed'))
        FROM workspace_runs
        WHERE conversation_id = conversations.id AND kind = 'agent'
        ORDER BY status IN ('running', 'waiting') DESC, started_at DESC, id DESC
        LIMIT 1
      ), status IN ('running', 'needs-input', 'failed')) AS needs_attention
      FROM conversations
      WHERE group_id = ? AND id IS NOT ? AND archived_at IS NULL AND settled_at IS NULL
    `).all(groupId, exceptId) as { snoozed_until: string | null; needs_attention: number }[];
    const nowTime = Date.parse(now);
    const wakeTimes = open.map(({ snoozed_until, needs_attention }) => (
      snoozed_until === null || needs_attention ? Number.NaN : Date.parse(snoozed_until)
    ));
    if (wakeTimes.length === 0 || !wakeTimes.every((time) => time > nowTime)) return null;
    return open[wakeTimes.indexOf(Math.max(...wakeTimes))]!.snoozed_until;
  }

  private snoozeJoining(joining: ConversationRow, until: string): boolean {
    if (
      joining.archived_at !== null
      || joining.settled_at !== null
      || joining.status === "running"
      || joining.status === "needs-input"
      || joining.snoozed_until === until
    ) return false;
    cachedStatement(this.database, "UPDATE conversations SET snoozed_until = ? WHERE id = ?")
      .run(until, joining.id);
    return true;
  }
}
