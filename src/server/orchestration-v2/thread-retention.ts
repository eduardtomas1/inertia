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

function purgeMergeBacksFrom(database: Database.Database, forkThreadId: string): void {
  const merges = cachedStatement(database, `SELECT DISTINCT thread_id, json_extract(payload_json, '$.id') AS id
    FROM orchestration_v2_events WHERE type = 'merge-back.prepared' AND thread_id <> ?
    AND json_extract(payload_json, '$.forkThreadId') = ?`).all(forkThreadId, forkThreadId) as { id: string; thread_id: string }[];
  for (const merge of merges) {
    purgeEvents(database, `thread_id = ? AND type IN ('merge-back.prepared', 'merge-back.changed')
      AND json_extract(payload_json, '$.id') = ?`, merge.thread_id, merge.id);
    cachedStatement(database, "DELETE FROM orchestration_v2_entities WHERE kind = 'merge-back' AND id = ?").run(merge.id);
  }
}

export function purgeOrchestrationThread(database: Database.Database, threadId: string): void {
  const before = latestSequence(database);
  purgeMergeBacksFrom(database, threadId);
  cachedStatement(database, "DELETE FROM orchestration_v2_effects WHERE thread_id = ?").run(threadId);
  purgeEvents(database, "thread_id = ?", threadId);
  cachedStatement(database, "DELETE FROM orchestration_v2_entities WHERE thread_id = ?").run(threadId);
  cachedStatement(database, "DELETE FROM orchestration_v2_receipts WHERE thread_id = ?").run(threadId);
  keepProjectionCurrent(database, before);
}

export function purgeOrchestrationProject(database: Database.Database, projectId: string): void {
  const before = latestSequence(database);
  cachedStatement(database, "DELETE FROM orchestration_v2_effects WHERE project_id = ?").run(projectId);
  purgeEvents(database, "project_id = ?", projectId);
  cachedStatement(database, "DELETE FROM orchestration_v2_entities WHERE project_id = ?").run(projectId);
  cachedStatement(database, "DELETE FROM orchestration_v2_receipts WHERE project_id = ?").run(projectId);
  keepProjectionCurrent(database, before);
}
