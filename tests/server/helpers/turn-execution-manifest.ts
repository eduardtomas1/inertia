import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import type { RuntimeStore } from "../../../src/server/database";
import {
  parseSanitizedTurnExecutionManifest,
  validateExecutionContextReference,
  type SanitizedTurnExecutionManifest,
} from "../../../src/server/runtime/turns/request-context";

export function readTurnExecutionManifest(
  store: RuntimeStore,
  turnId: string,
): SanitizedTurnExecutionManifest | null {
  store.agentTurn(turnId);
  const database = (store as unknown as { database: Database.Database }).database;
  const row = database.prepare(`
    SELECT manifest_json
    FROM turn_execution_manifests
    WHERE turn_id = ?
  `).get(turnId) as { manifest_json: string } | undefined;
  if (!row) return null;
  const manifest = parseSanitizedTurnExecutionManifest(JSON.parse(row.manifest_json));
  const references = database.prepare(`
    SELECT ordinal, digest, kind, label, byte_size, truncated
    FROM turn_execution_context_refs
    WHERE turn_id = ?
    ORDER BY ordinal ASC
  `).all(turnId) as Array<{
    ordinal: number;
    digest: string;
    kind: string;
    label: string;
    byte_size: number;
    truncated: 0 | 1;
  }>;
  if (references.length !== manifest.references.length) {
    throw new Error("Turn execution manifest reference rows are incomplete.");
  }
  for (const [ordinal, reference] of manifest.references.entries()) {
    const rowReference = references[ordinal];
    const digest = validateExecutionContextReference(reference.reference);
    if (
      !rowReference
      || rowReference.ordinal !== ordinal
      || rowReference.digest !== digest
      || rowReference.kind !== reference.kind
      || rowReference.label !== reference.label
      || rowReference.byte_size !== reference.byteSize
      || Boolean(rowReference.truncated) !== reference.truncated
    ) {
      throw new Error("Turn execution manifest reference metadata is malformed.");
    }
    const blob = database.prepare(`
      SELECT byte_size, content
      FROM turn_execution_context_blobs
      WHERE digest = ?
    `).get(digest) as { byte_size: number; content: string } | undefined;
    if (
      !blob
      || blob.byte_size !== reference.byteSize
      || Buffer.byteLength(blob.content, "utf8") !== reference.byteSize
      || createHash("sha256").update(blob.content, "utf8").digest("hex") !== digest
    ) {
      throw new Error("Turn execution manifest refers to missing or malformed content.");
    }
  }
  return manifest;
}
