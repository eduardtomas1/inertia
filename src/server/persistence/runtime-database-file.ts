import Database from "better-sqlite3";

export function openRuntimeDatabaseFile(databasePath: string): Database.Database {
  return new Database(databasePath);
}
