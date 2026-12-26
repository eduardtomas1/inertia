import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { runDatabaseMigrations, type DatabaseMigration } from "../../src/server/database-migrations";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { migrateRuntimeDatabase, runtimeMigrationCatalog } from "../../src/server/persistence/migrations/runtime-catalog";
import { openRuntimeConnection } from "../../src/server/persistence/runtime-connection-pragmas";
import {
  migratedDatabaseTemplate,
  migrationCatalogDigest,
  provisionMigratedDatabase,
} from "../support/migrated-database-template";

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;
const directories: string[] = [];

function databasePath(name = "inertia.sqlite"): string {
  const directory = mkdtempSync(join(tmpdir(), "inertia-template-test-"));
  directories.push(directory);
  return join(directory, name);
}

afterEach(() => {
  vi.useRealTimers();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

function withDatabase<T>(path: string, read: (database: Database.Database) => T): T {
  const database = new Database(path);
  try {
    return read(database);
  } finally {
    database.close();
  }
}

function describeDatabase(path: string) {
  return withDatabase(path, (database) => {
    const schema = database
      .prepare("SELECT type, name, tbl_name, rootpage, sql FROM sqlite_schema ORDER BY rowid")
      .all() as Array<{ type: string; name: string }>;
    const rows = Object.fromEntries(schema
      .filter(({ type }) => type === "table")
      .map(({ name }) => [
        name,
        (database.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all() as Array<Record<string, unknown>>)
          .map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) => [
            column,
            typeof value === "string" && ISO_TIMESTAMP.test(value) ? "<timestamp>" : value,
          ]))),
      ]));
    const pragmas = Object.fromEntries([
      "user_version", "application_id", "auto_vacuum", "journal_mode", "page_size", "page_count",
      "freelist_count", "encoding", "schema_version",
    ].map((name) => [name, database.pragma(name, { simple: true })]));
    return { pragmas, schema, rows };
  });
}

function appliedAt(path: string): Map<number, string> {
  return withDatabase(path, (database) => new Map(
    (database.prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version").all() as Array<{
      version: number; applied_at: string;
    }>).map(({ version, applied_at }) => [version, applied_at]),
  ));
}

function extendedCatalog(): DatabaseMigration[] {
  const catalog = runtimeMigrationCatalog();
  return [...catalog, {
    version: catalog.length + 1,
    name: "TemplateProbe",
    up: "CREATE TABLE template_probe (id INTEGER PRIMARY KEY)",
  }];
}

describe("migrated database template", () => {
  it("provisions a database identical to a freshly migrated one in schema, bookkeeping, pragmas and rows", () => {
    const fresh = databasePath();
    withDatabase(fresh, (database) => openRuntimeConnection(database, migrateRuntimeDatabase));

    const provisioned = databasePath();
    expect(provisionMigratedDatabase(provisioned)).toBe(true);
    expect(readFileSync(provisioned).equals(migratedDatabaseTemplate())).toBe(true);
    expect(existsSync(`${provisioned}-wal`)).toBe(false);
    const untouched = describeDatabase(provisioned);

    const reopened = withDatabase(provisioned, (database) => {
      let applied: readonly number[] | undefined;
      openRuntimeConnection(database, (connection) => {
        applied = runDatabaseMigrations(connection, runtimeMigrationCatalog()).appliedVersions;
      });
      return applied;
    });

    const expected = describeDatabase(fresh);
    expect(expected.pragmas).toMatchObject({ journal_mode: "wal", auto_vacuum: 2 });
    expect(expected.rows.schema_migrations).toHaveLength(CURRENT_DATABASE_SCHEMA_VERSION);
    expect(untouched).toEqual(expected);
    expect(reopened).toEqual([]);
    expect(describeDatabase(provisioned)).toEqual(expected);
  });

  it("builds one template per catalog and a different one as soon as the catalog changes", () => {
    const catalog = runtimeMigrationCatalog();
    const template = migratedDatabaseTemplate(catalog);
    expect(migratedDatabaseTemplate(runtimeMigrationCatalog())).toBe(template);

    const extended = extendedCatalog();
    expect(migrationCatalogDigest(extended)).not.toBe(migrationCatalogDigest(catalog));
    const extendedPath = databasePath();
    expect(provisionMigratedDatabase(extendedPath, extended)).toBe(true);
    expect(describeDatabase(extendedPath).rows).toHaveProperty("template_probe", []);
    expect(appliedAt(extendedPath).size).toBe(catalog.length + 1);

    const currentPath = databasePath();
    expect(provisionMigratedDatabase(currentPath)).toBe(true);
    expect(describeDatabase(currentPath).rows).not.toHaveProperty("template_probe");
    expect(appliedAt(currentPath).size).toBe(catalog.length);
  });

  it("gives an edited migration its own digest, whether it is SQL or a function", () => {
    const catalog = runtimeMigrationCatalog();
    const last = catalog.at(-1)!;
    const digests = new Set([
      migrationCatalogDigest(catalog),
      migrationCatalogDigest([...catalog.slice(0, -1), { ...last, up: "SELECT 1" }]),
      migrationCatalogDigest([...catalog.slice(0, -1), { ...last, up: (database) => database.exec("SELECT 1") }]),
      migrationCatalogDigest([...catalog.slice(0, -1), { ...last, up: (database) => database.exec("SELECT 2") }]),
      migrationCatalogDigest([...catalog.slice(0, -1), { ...last, name: `${last.name}Renamed` }]),
      migrationCatalogDigest([...catalog.slice(0, -1), {
        ...last, foreignKeys: last.foreignKeys === "off" ? undefined : "off" as const,
      }]),
      migrationCatalogDigest(catalog.slice(0, -1)),
    ]);
    expect(digests.size).toBe(7);
  });

  it("never touches a database that already exists, an interrupted one, or one that is not a file", () => {
    const existing = databasePath();
    writeFileSync(existing, "");
    expect(provisionMigratedDatabase(existing)).toBe(false);
    expect(readFileSync(existing)).toHaveLength(0);

    for (const suffix of ["-wal", "-shm", "-journal"]) {
      const interrupted = databasePath();
      writeFileSync(`${interrupted}${suffix}`, "left behind");
      expect(provisionMigratedDatabase(interrupted)).toBe(false);
      expect(existsSync(interrupted)).toBe(false);
    }

    expect(provisionMigratedDatabase(":memory:")).toBe(false);
    expect(provisionMigratedDatabase("")).toBe(false);
    expect(existsSync(":memory:")).toBe(false);
  });

  it("leaves a database alone when its catalog cannot be migrated or its directory is missing", () => {
    const broken = [...runtimeMigrationCatalog(), {
      version: runtimeMigrationCatalog().length + 1,
      name: "Broken",
      up: "CREATE TABLE schema_migrations (already INTEGER)",
    }];
    const path = databasePath();
    expect(provisionMigratedDatabase(path, broken)).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(provisionMigratedDatabase(join(path, "missing", "inertia.sqlite"))).toBe(false);
  });

  it("keeps provisioned databases and the template isolated from each other", () => {
    const template = Buffer.from(migratedDatabaseTemplate());
    const first = databasePath("first.sqlite");
    const second = databasePath("second.sqlite");
    expect(provisionMigratedDatabase(first)).toBe(true);
    expect(provisionMigratedDatabase(second)).toBe(true);
    withDatabase(first, (database) => {
      database.exec("CREATE TABLE only_in_first (id INTEGER PRIMARY KEY); INSERT INTO only_in_first DEFAULT VALUES;");
    });
    expect(describeDatabase(first).rows).toHaveProperty("only_in_first");
    expect(describeDatabase(second).rows).not.toHaveProperty("only_in_first");
    expect(migratedDatabaseTemplate().equals(template)).toBe(true);
  });
});

describe("runtime stores under the test setup", () => {
  it("open a new database from the template and still run the migration path over it", () => {
    const built = databasePath("template.sqlite");
    writeFileSync(built, migratedDatabaseTemplate());
    const templateTimes = appliedAt(built);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2001-01-01T00:00:00.000Z"));
    const path = databasePath();
    const store = new RuntimeStore(path, join(path, "..", "workspace"), { recoverInterruptedRuns: false });
    expect(store.databaseRecoveryReport().outcome).toBe("first-launch");
    store.close();

    expect(appliedAt(path)).toEqual(templateTimes);
    expect(templateTimes.size).toBe(CURRENT_DATABASE_SCHEMA_VERSION);
  });

  it("migrate an older database for real instead of replacing it", () => {
    const path = databasePath();
    const olderVersion = CURRENT_DATABASE_SCHEMA_VERSION - 5;
    withDatabase(path, (database) => openRuntimeConnection(database, (connection) => {
      migrateRuntimeDatabase(connection, olderVersion);
    }));
    const before = appliedAt(path);
    expect(before.size).toBe(olderVersion);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2001-01-01T00:00:00.000Z"));
    new RuntimeStore(path, join(path, "..", "workspace"), { recoverInterruptedRuns: false }).close();

    const after = appliedAt(path);
    expect(after.size).toBe(CURRENT_DATABASE_SCHEMA_VERSION);
    for (const [version, time] of after) {
      expect(time, `migration ${version}`).toBe(before.get(version) ?? "2001-01-01T00:00:00.000Z");
    }
  });

  it("keep an in-memory database on the real migration path", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2001-01-01T00:00:00.000Z"));
    const memory = new Database(":memory:");
    try {
      migrateRuntimeDatabase(memory);
      const times = memory.prepare("SELECT DISTINCT applied_at FROM schema_migrations").pluck().all();
      expect(times).toEqual(["2001-01-01T00:00:00.000Z"]);
    } finally {
      memory.close();
    }
  });

  it("leave the production boundary a plain open that provisions nothing", async () => {
    const actual = await vi.importActual<typeof import("../../src/server/persistence/runtime-database-file")>(
      "../../src/server/persistence/runtime-database-file",
    );
    const path = databasePath();
    const database = actual.openRuntimeDatabaseFile(path);
    try {
      expect(database.pragma("page_count", { simple: true })).toBe(0);
      expect(database.prepare("SELECT count(*) FROM sqlite_schema").pluck().get()).toBe(0);
    } finally {
      database.close();
    }
    expect(readFileSync(path)).toHaveLength(0);
  });
});
