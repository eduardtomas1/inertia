import type Database from "better-sqlite3";

import type {
  ConversationPlace,
  ConversationSelectionChange,
  ConversationSelectionRestore,
} from "../../shared/conversation-selection";
import type { ConversationGroupRepository } from "./conversation-group-repository";
import type { ConversationRepository } from "./conversation-repository";
import type { ConversationRow } from "./rows";
import { cachedStatement } from "./statement-cache";

export class ConversationSelectionRefusal extends Error {}

const MISSING = "One of those chats is no longer in the list. Nothing was changed.";
const BUSY = "One of those chats is working or waiting for you. Nothing was changed.";

export interface ConversationSelectionWrite {
  contextUndoId?: string;
  previous: ConversationPlace[];
  snoozedWithGroup: string | null;
}

function placeOf(row: ConversationRow): ConversationPlace {
  return {
    conversationId: row.id,
    pinnedAt: row.pinned_at ?? null,
    settledAt: row.settled_at,
    markedUnreadAt: row.marked_unread_at ?? null,
    lastViewedAt: row.last_viewed_at,
    snoozedUntil: row.snoozed_until ?? null,
    group: row.group_id && row.group_name
      ? { id: row.group_id, name: row.group_name, order: row.group_order ?? 0 }
      : null,
  };
}

export class ConversationSelectionRepository {
  constructor(
    private readonly database: Database.Database,
    private readonly conversations: Pick<ConversationRepository, "settle" | "restoreSettled" | "update">,
    private readonly groups: Pick<ConversationGroupRepository, "moveAll" | "putBack" | "contextUndo">,
  ) {}

  change(
    conversationIds: readonly string[],
    change: ConversationSelectionChange,
    busy: (conversationId: string) => boolean,
    now?: string,
  ): ConversationSelectionWrite {
    return this.database.transaction((): ConversationSelectionWrite => {
      const rows = conversationIds.map((id) => {
        const row = this.find(id);
        if (!row || row.archived_at !== null || row.relationship_to_parent === "subagent") {
          throw new ConversationSelectionRefusal(MISSING);
        }
        return row;
      });
      const needsRest = (change.kind === "settle" && change.settled) || (change.kind === "snooze" && change.until !== null);
      if (needsRest && rows.some(({ id, status }) => status === "running" || status === "needs-input" || busy(id))) {
        throw new ConversationSelectionRefusal(BUSY);
      }
      if (change.kind === "group") {
        const selected = new Set(conversationIds);
        const neighbours = this.members(change.group?.id ?? null).filter(({ id }) => !selected.has(id));
        const snapshot = this.groups.contextUndo.capture(conversationIds, change.group?.id ?? null);
        const { changed, snoozedWithGroup } = this.groups.moveAll(conversationIds, change.group, change.anchor, now);
        const moved = new Set(changed);
        return { previous: [...rows, ...neighbours].filter(({ id }) => moved.has(id)).map(placeOf), snoozedWithGroup,
          ...this.groups.contextUndo.remember(snapshot) };
      }
      const changed = rows.filter((row) => !this.applied(row, change));
      for (const { id } of changed) {
        if (change.kind === "settle") this.conversations.settle(id, change.settled);
        else if (change.kind === "pin") {
          this.conversations.update(id, { pinnedAt: change.pinned ? now ?? new Date().toISOString() : null });
        } else this.conversations.update(id, { snoozedUntil: change.until });
      }
      return { previous: changed.map(placeOf), snoozedWithGroup: null };
    })();
  }

  restore({ change, previous, snoozedWithGroup, contextUndoId }: ConversationSelectionRestore): string[] {
    const undoId = change.kind === "group" ? contextUndoId : undefined;
    return this.database.transaction((): string[] => this.groups.contextUndo.restore(undoId, () => {
      const places = previous.filter(({ conversationId }) => {
        const row = this.find(conversationId);
        return row !== undefined && row.archived_at === null && this.applied(row, change);
      });
      if (change.kind === "settle") this.conversations.restoreSettled(places);
      for (const place of places) {
        const { conversationId: id } = place;
        if (change.kind === "pin") this.conversations.update(id, { pinnedAt: place.pinnedAt });
        else if (change.kind === "snooze") this.conversations.update(id, { snoozedUntil: place.snoozedUntil });
        else if (change.kind === "group") {
          this.groups.putBack(id, place.group);
          if (snoozedWithGroup === null) continue;
          cachedStatement(this.database, "UPDATE conversations SET snoozed_until = ? WHERE id = ? AND snoozed_until = ?")
            .run(place.snoozedUntil, id, snoozedWithGroup);
        }
      }
      return places.map(({ conversationId }) => conversationId);
    }))();
  }

  private find(conversationId: string): ConversationRow | undefined {
    return cachedStatement(this.database, "SELECT * FROM conversations WHERE id = ?")
      .get(conversationId) as ConversationRow | undefined;
  }

  private members(groupId: string | null): ConversationRow[] {
    return cachedStatement(this.database, "SELECT * FROM conversations WHERE group_id = ?")
      .all(groupId) as ConversationRow[];
  }

  private applied(row: ConversationRow, change: ConversationSelectionChange): boolean {
    if (change.kind === "pin") return Boolean(row.pinned_at) === change.pinned;
    if (change.kind === "settle") return (row.settled_at !== null) === change.settled;
    if (change.kind === "snooze") return (row.snoozed_until ?? null) === change.until;
    return (row.group_id ?? null) === (change.group?.id ?? null);
  }
}
