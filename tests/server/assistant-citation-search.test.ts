import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import { searchMessages } from "../../src/server/persistence/message-search";
import {
  ASSISTANT_CITATION_SEARCH_TEXT_SCHEMA_VERSION,
  assistantCitationSearchTextMigration,
} from "../../src/server/persistence/migrations/assistant-citation-search-text";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { runtimeMigrationCatalog } from "../../src/server/persistence/migrations/runtime-catalog";
import { serializeAssistantCitation } from "../../src/shared/assistant-citations";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.reverse()) await close(); cleanup.length = 0; });

const QUOTE = "cache the parsed config per worktree";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "inertia-citation-search-"));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const databasePath = join(directory, "inertia.sqlite");
  const store = new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false });
  cleanup.push(() => store.close());
  const project = store.createProject("Citation search", directory);
  const conversation = store.createConversation(project.id, "Quoted history");
  const reader = new Database(databasePath, { readonly: true });
  const writer = new Database(databasePath);
  cleanup.push(() => { reader.close(); writer.close(); });
  const marker = serializeAssistantCitation({
    version: 1,
    conversationId: conversation.id,
    messageId: "answer-1",
    text: `We should ${QUOTE} today.`,
    comment: "Is the rollout safe?",
    start: 0,
    end: 22 + QUOTE.length,
    prefix: "",
    suffix: "",
  });
  const message = store.createMessage(conversation.id, `${marker}\n\nPlease apply it.`, "user");
  return { store, reader, writer, message };
}

function indexEverything(store: RuntimeStore): void {
  for (let batch = 0; batch < 1_000; batch += 1) if (!store.indexMessageSearchBatch(1_000).remaining) return;
  throw new Error("Indexing did not settle.");
}

function hits(reader: Database.Database, query: string): string[] {
  return searchMessages(reader, query).hits.map(({ messageId }) => messageId);
}

describe("searching quoted assistant text", () => {
  it("is registered as schema 135 after the project agent context reads", () => {
    expect(ASSISTANT_CITATION_SEARCH_TEXT_SCHEMA_VERSION).toBe(135);
    expect(CURRENT_DATABASE_SCHEMA_VERSION).toBeGreaterThan(ASSISTANT_CITATION_SEARCH_TEXT_SCHEMA_VERSION);
    const catalog = runtimeMigrationCatalog();
    expect(catalog.find(({ version }) => version === 134)?.name).toBe("RecordProjectAgentContextReads");
    expect(catalog.find(({ version }) => version === 135)).toMatchObject({
      version: 135,
      name: assistantCitationSearchTextMigration.name,
    });
  });

  it("finds a phrase that only occurs inside a citation, before and after indexing", async () => {
    const { store, reader, message } = await fixture();
    expect(hits(reader, QUOTE)).toEqual([message.id]);
    indexEverything(store);
    expect(hits(reader, QUOTE)).toEqual([message.id]);
    expect(hits(reader, "rollout safe")).toEqual([message.id]);
    expect(hits(reader, "inertia-citation")).toEqual([]);
  });

  it("reindexes citation messages that were indexed as raw markers", async () => {
    const { store, reader, writer, message } = await fixture();
    indexEverything(store);
    writer.exec("INSERT INTO message_search_index (message_search_index) VALUES ('delete-all')");
    writer.prepare(`
      INSERT INTO message_search_index (rowid, content)
      SELECT d.document_id, m.content FROM message_search_documents d JOIN messages m ON m.id = d.message_id
    `).run();
    expect(hits(reader, QUOTE)).toEqual([]);
    writer.exec(assistantCitationSearchTextMigration.up as string);
    expect(writer.prepare("SELECT state FROM message_search_documents WHERE message_id = ?").pluck().get(message.id)).toBe(0);
    expect(hits(reader, QUOTE)).toEqual([message.id]);
    indexEverything(store);
    expect(hits(reader, QUOTE)).toEqual([message.id]);
  });
});
