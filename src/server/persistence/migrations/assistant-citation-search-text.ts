import type { DatabaseMigrationDefinition } from "./catalog";

export const ASSISTANT_CITATION_SEARCH_TEXT_SCHEMA_VERSION = 135;

export const assistantCitationSearchTextMigration: DatabaseMigrationDefinition = {
  name: "ReindexMessagesWithAssistantCitations",
  up: `
    DELETE FROM message_search_index WHERE rowid IN (
      SELECT d.document_id FROM message_search_documents d
      JOIN messages m ON m.id = d.message_id
      WHERE d.state = 1 AND m.role = 'user' AND (
        instr(m.content, 'inertia-citation://v1/') > 0
        OR EXISTS (
          SELECT 1 FROM message_content_chunks c
          WHERE c.message_id = m.id AND instr(c.content, 'inertia-citation://v1/') > 0
        )
      )
    );
    UPDATE message_search_documents SET state = 0
    WHERE state <> 0 AND message_id IN (
      SELECT m.id FROM messages m
      WHERE m.role = 'user' AND (
        instr(m.content, 'inertia-citation://v1/') > 0
        OR EXISTS (
          SELECT 1 FROM message_content_chunks c
          WHERE c.message_id = m.id AND instr(c.content, 'inertia-citation://v1/') > 0
        )
      )
    );
  `,
};
