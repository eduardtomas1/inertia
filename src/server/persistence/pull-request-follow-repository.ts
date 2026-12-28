import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

import type { ConversationShell } from "../../shared/contracts/app";
import {
  pullRequestFollowSchema, pullRequestIdentitySchema,
  type PullRequestFollow, type PullRequestIdentity,
} from "../../shared/pull-request-follow";
import { nextPollAt, storedFollowSchema, type StoredFollow } from "../git/pull-request-follow-state";
import { cachedStatement } from "./statement-cache";

export const MAX_ACTIVE_PULL_REQUESTS = 24;

export interface PullRequestFollowRow {
  conversation_id: string;
  link_id: string;
  host: string;
  repository: string;
  number: number;
  next_poll_at: number | null;
  status_json: string;
}

export interface Subscription {
  conversationId: string;
  identity: PullRequestIdentity;
  linkId: string;
  data: StoredFollow;
  view: PullRequestFollow;
}

function readRow(row: PullRequestFollowRow | undefined): Subscription | null {
  if (!row?.link_id) return null;
  try {
    const data = storedFollowSchema.parse(JSON.parse(row.status_json));
    const identity = pullRequestIdentitySchema.parse({ host: row.host, repository: row.repository, number: row.number });
    const view = pullRequestFollowSchema.parse({
      ...identity, ...data.status, linkId: row.link_id, repositoryPath: data.repositoryPath,
      nextPollAt: row.next_poll_at === null ? null : new Date(row.next_poll_at).toISOString(),
    });
    return { conversationId: row.conversation_id, linkId: row.link_id, identity, data, view };
  } catch {
    return null;
  }
}

export function createFollowProjection() {
  const views = new Map<string, { json: string; next: number | null; view: PullRequestFollow }>();
  return (shell: ConversationShell, row: PullRequestFollowRow): ConversationShell => {
    if (!row.link_id || shell.archivedAt !== null || shell.id !== row.conversation_id) return shell;
    const saved = views.get(shell.id);
    let view = saved?.view;
    if (!view || view.linkId !== row.link_id || view.host !== row.host || view.repository !== row.repository
      || view.number !== row.number || saved?.next !== row.next_poll_at || saved.json !== row.status_json) {
      view = readRow(row)?.view;
      if (!view) return shell;
      if (views.size >= MAX_ACTIVE_PULL_REQUESTS * 2 && !saved) views.delete(views.keys().next().value!);
      views.set(shell.id, { json: row.status_json, next: row.next_poll_at, view });
    }
    return { ...shell, pullRequestFollow: { ...view, checkProblems: view.checkProblems.map((check) => ({ ...check })) } };
  };
}

export class PullRequestFollowRepository {
  constructor(private readonly database: Database.Database) {}

  get(conversationId: string): Subscription | null {
    return readRow(cachedStatement(this.database, "SELECT * FROM pull_request_follows WHERE conversation_id = ?")
      .get(conversationId) as PullRequestFollowRow | undefined);
  }

  nextDue(): number | null {
    for (const row of this.scheduled()) if (readRow(row)) return row.next_poll_at;
    return null;
  }

  private scheduled(until = Number.MAX_SAFE_INTEGER): Iterable<PullRequestFollowRow> {
    return cachedStatement(this.database, `
      SELECT * FROM pull_request_follows WHERE next_poll_at <= ?
      ORDER BY next_poll_at, repository, number
    `).iterate(until) as Iterable<PullRequestFollowRow>;
  }

  due(now: number, limit: number): PullRequestIdentity[] {
    if (limit <= 0) return [];
    const identities = new Map<string, PullRequestIdentity>();
    for (const row of this.scheduled(now)) {
      const subscription = readRow(row);
      if (!subscription) continue;
      const key = subscription.identity.repository.toLowerCase() + "#" + subscription.identity.number;
      if (identities.has(key)) continue;
      identities.set(key, subscription.identity);
      if (identities.size >= limit) break;
    }
    return [...identities.values()];
  }

  canFollow(identity: PullRequestIdentity): boolean {
    const scheduled = this.due(Number.MAX_SAFE_INTEGER, MAX_ACTIVE_PULL_REQUESTS);
    return scheduled.length < MAX_ACTIVE_PULL_REQUESTS || scheduled.some(({ repository, number }) =>
      number === identity.number && repository.toLowerCase() === identity.repository.toLowerCase());
  }

  subscribers(identity: PullRequestIdentity): Subscription[] {
    const rows = cachedStatement(this.database, `
      SELECT * FROM pull_request_follows
      WHERE host = ? AND repository = ? AND number = ? AND next_poll_at IS NOT NULL
    `).all(identity.host, identity.repository, identity.number) as PullRequestFollowRow[];
    return rows.flatMap((row) => readRow(row) ?? []);
  }

  link(projectId: string, conversationId: string, identity: PullRequestIdentity, data: StoredFollow, now: number): boolean {
    const { host, repository, number } = pullRequestIdentitySchema.parse(identity);
    return this.database.transaction(() => {
      if (this.get(conversationId) || !this.canFollow(identity)) return false;
      const result = cachedStatement(this.database, `
        INSERT INTO pull_request_follows(conversation_id, link_id, host, repository, number, next_poll_at, status_json)
        SELECT id, ?, ?, ?, ?, ?, ? FROM conversations
        WHERE id = ? AND project_id = ? AND archived_at IS NULL
        ON CONFLICT(conversation_id) DO UPDATE SET link_id = excluded.link_id, host = excluded.host,
          repository = excluded.repository, number = excluded.number, next_poll_at = excluded.next_poll_at,
          status_json = excluded.status_json
      `).run(randomUUID(), host, repository, number, nextPollAt(data, now), JSON.stringify(storedFollowSchema.parse(data)), conversationId, projectId);
      return result.changes === 1;
    })();
  }

  unlink(conversationId: string, linkId: string): boolean {
    return cachedStatement(this.database, "DELETE FROM pull_request_follows WHERE conversation_id = ? AND link_id = ?")
      .run(conversationId, linkId).changes === 1;
  }

  acknowledge(conversationId: string, linkId: string, alertId: string): boolean {
    return cachedStatement(this.database, `
      UPDATE pull_request_follows SET status_json = json_set(status_json,
        '$.pending', json('[]'), '$.status.alertId', NULL, '$.status.alertReason', NULL)
      WHERE conversation_id = ? AND link_id = ? AND json_extract(status_json, '$.status.alertId') = ?
    `).run(conversationId, linkId, alertId).changes === 1;
  }

  update(
    links: readonly Subscription[],
    now: number,
    reduce: (current: StoredFollow) => StoredFollow | null,
  ): string[] {
    return this.database.transaction(() => {
      const changed: string[] = [];
      const save = cachedStatement(this.database, `
        UPDATE pull_request_follows SET status_json = ?, next_poll_at = ?
        WHERE conversation_id = ? AND link_id = ? AND next_poll_at IS NOT NULL
      `);
      for (const { conversationId, linkId } of links) {
        const current = this.get(conversationId);
        if (!current || current.linkId !== linkId || current.view.state !== "open") continue;
        const data = reduce(current.data);
        if (data && save.run(JSON.stringify(storedFollowSchema.parse(data)), nextPollAt(data, now), conversationId, linkId).changes) {
          changed.push(conversationId);
        }
      }
      return changed;
    })();
  }
}
