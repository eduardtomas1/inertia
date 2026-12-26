import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";

import { runDatabaseMigrations, type DatabaseMigration } from "../../src/server/database-migrations";
import { runtimeMigrationCatalog } from "../../src/server/persistence/migrations/runtime-catalog";
import { openRuntimeConnection } from "../../src/server/persistence/runtime-connection-pragmas";

const DATABASE_FAMILY_SUFFIXES = ["", "-wal", "-shm", "-journal"];
const templates = new Map<string, Buffer>();

export function migrationCatalogDigest(catalog: readonly DatabaseMigration[]): string {
  const hash = createHash("sha256");
  for (const { version, name, foreignKeys, up } of catalog) {
    hash.update([version, name, foreignKeys ?? "", typeof up, String(up)].join("\0"));
    hash.update("\0\0");
  }
  return hash.digest("hex");
}

export function migratedDatabaseTemplate(
  catalog: readonly DatabaseMigration[] = runtimeMigrationCatalog(),
): Buffer {
  const digest = migrationCatalogDigest(catalog);
  const cached = templates.get(digest);
  if (cached) return cached;
  const directory = mkdtempSync(join(tmpdir(), "inertia-migrated-template-"));
  try {
    const databasePath = join(directory, "template.sqlite");
    const database = new Database(databasePath);
    try {
      openRuntimeConnection(database, (connection) => {
        runDatabaseMigrations(connection, catalog);
      });
      database.pragma("wal_checkpoint(TRUNCATE)");
    } finally {
      database.close();
    }
    const template = readFileSync(databasePath);
    templates.set(digest, template);
    return template;
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

export function provisionMigratedDatabase(
  databasePath: string,
  catalog?: readonly DatabaseMigration[],
): boolean {
  if (databasePath === "" || databasePath === ":memory:") return false;
  try {
    if (DATABASE_FAMILY_SUFFIXES.some((suffix) => existsSync(`${databasePath}${suffix}`))) return false;
    writeFileSync(databasePath, migratedDatabaseTemplate(catalog), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
