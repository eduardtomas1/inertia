import { vi } from "vitest";

vi.mock("../../src/server/persistence/runtime-database-file", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/server/persistence/runtime-database-file")>();
  const { provisionMigratedDatabase } = await import("./migrated-database-template");
  return {
    ...original,
    openRuntimeDatabaseFile: (databasePath: string) => {
      provisionMigratedDatabase(databasePath);
      return original.openRuntimeDatabaseFile(databasePath);
    },
  };
});
