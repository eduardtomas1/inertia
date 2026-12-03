import type Database from "better-sqlite3";

import { cachedStatement } from "../persistence/statement-cache";

const PROJECTION_NAME = "orchestration-v2";

function latestSequence(database: Database.Database): number {
  return (cachedStatement(database, "SELECT COALESCE(MAX(sequence), 0) AS sequence FROM orchestration_v2_events")
    .get() as { sequence: number }).sequence;
}

function keepProjectionCurrent(database: Database.Database, before: number): void {
  const after = latestSequence(database);
  if (after === before) return;
  cachedStatement(database, `UPDATE orchestration_v2_projection_metadata SET last_sequence = ?, updated_at = ?
    WHERE projection_name = ? AND last_sequence = ?`).run(after, new Date().toISOString(), PROJECTION_NAME, before);
}

function purgeEvents(database: Database.Database, where: string, ...parameters: string[]): void {
  cachedStatement(database, `DELETE FROM orchestration_v2_effects WHERE event_sequence IN
    (SELECT sequence FROM orchestration_v2_events WHERE ${where})`).run(...parameters);
  cachedStatement(database, `DELETE FROM orchestration_v2_events WHERE ${where}`).run(...parameters);
}

function forkNamedBySurvivingMergeBack(database: Database.Database, threadId: string): boolean {
  const fork = cachedStatement(database, `SELECT json_extract(payload_json, '$.parentThreadId') AS parentThreadId
    FROM orchestration_v2_entities WHERE kind = 'fork' AND id = ?`).get(threadId) as { parentThreadId: string | null } | undefined;
  if (!fork?.parentThreadId || fork.parentThreadId === threadId) return false;
  return cachedStatement(database, `SELECT 1 FROM orchestration_v2_events WHERE thread_id = ? AND type = 'merge-back.prepared'
    AND json_extract(payload_json, '$.forkThreadId') = ? LIMIT 1`).get(fork.parentThreadId, threadId) !== undefined;
}

function anonymizeRetainedRegistration(database: Database.Database, threadId: string): void {
  cachedStatement(database, `UPDATE orchestration_v2_events SET payload_json = json_set(payload_json, '$.title', '')
    WHERE thread_id = ? AND type = 'thread.registered'`).run(threadId);
  cachedStatement(database, `UPDATE orchestration_v2_entities SET payload_json = (SELECT payload_json FROM orchestration_v2_events
    WHERE thread_id = ? AND type = 'thread.registered') WHERE kind = 'thread' AND id = ?`).run(threadId, threadId);
}

export function purgeOrchestrationThread(database: Database.Database, threadId: string): void {
  const before = latestSequence(database);
  const keepLineage = forkNamedBySurvivingMergeBack(database, threadId);
  cachedStatement(database, "DELETE FROM orchestration_v2_effects WHERE thread_id = ?").run(threadId);
  purgeEvents(database, keepLineage ? "thread_id = ? AND type NOT IN ('thread.registered', 'thread.forked')" : "thread_id = ?", threadId);
  cachedStatement(database, keepLineage
    ? "DELETE FROM orchestration_v2_entities WHERE thread_id = ? AND kind NOT IN ('thread', 'fork')"
    : "DELETE FROM orchestration_v2_entities WHERE thread_id = ?").run(threadId);
  if (keepLineage) anonymizeRetainedRegistration(database, threadId);
  cachedStatement(database, "DELETE FROM orchestration_v2_receipts WHERE thread_id = ?").run(threadId);
  keepProjectionCurrent(database, before);
  for (const stub of deletedForkStubsOf(database, threadId)) purgeOrchestrationThread(database, stub);
}

function deletedForkStubsOf(database: Database.Database, threadId: string): string[] {
  return (cachedStatement(database, `SELECT fork.thread_id FROM orchestration_v2_entities AS fork
    WHERE fork.kind = 'fork' AND json_extract(fork.payload_json, '$.parentThreadId') = ? AND fork.thread_id <> ?
      AND NOT EXISTS (SELECT 1 FROM conversations WHERE conversations.id = fork.thread_id)`)
    .all(threadId, threadId) as { thread_id: string }[]).map(({ thread_id }) => thread_id);
}

export function purgeOrchestrationProject(database: Database.Database, projectId: string): void {
  const before = latestSequence(database);
  cachedStatement(database, "DELETE FROM orchestration_v2_effects WHERE project_id = ?").run(projectId);
  purgeEvents(database, "project_id = ?", projectId);
  cachedStatement(database, "DELETE FROM orchestration_v2_entities WHERE project_id = ?").run(projectId);
  cachedStatement(database, "DELETE FROM orchestration_v2_receipts WHERE project_id = ?").run(projectId);
  keepProjectionCurrent(database, before);
}
