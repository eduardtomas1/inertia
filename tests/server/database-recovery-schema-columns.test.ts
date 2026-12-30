import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeStore } from "../../src/server/database";
import {
  DatabaseBackupManager,
  databaseRecoveryPaths,
} from "../../src/server/persistence/database-recovery";
import { CURRENT_DATABASE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/catalog";
import { TURN_SCOPED_INDEXES_SCHEMA_VERSION } from "../../src/server/persistence/migrations/turn-scoped-indexes";
import { DUO_COMPARISON_BRIEFS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/duo-comparison-briefs";
import { ORCHESTRATION_V2_RECEIPT_STATUS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/orchestration-v2-receipt-status";
import { QUEUE_ITEMS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/queue-items";
import { SCHEDULED_TASKS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/scheduled-tasks";
import { CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-subagent-lineage";
import { CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-erp-build-policies";
import { CONVERSATION_GROUPS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-groups";
import { CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION } from "../../src/server/persistence/migrations/conversation-group-context";
import { PULL_REQUEST_FOLLOWS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/pull-request-follows";
import { REVIEW_TEAMS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/review-teams";
import { WORKTREE_SETUP_SCHEMA_VERSION } from "../../src/server/persistence/migrations/worktree-setup";
import { WATCHER_LIVE_DELIVERY_SCHEMA_VERSION } from "../../src/server/persistence/migrations/watcher-live-delivery";
import { PROJECT_PROFILES_SCHEMA_VERSION } from "../../src/server/persistence/migrations/project-profiles";
import { removeDelegatedTasksFromFixture } from "../support/legacy-project-settings-schema";
import { CUSTOM_AGENTS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/custom-agents";
import { LIBRARY_SCHEMA_VERSION } from "../../src/server/persistence/migrations/library";
import { AGENT_CONTEXT_READ_MANAGED_ACCESS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/agent-context-read-managed-access";
import { TODO_SOURCE_CONVERSATION_SCHEMA_VERSION } from "../../src/server/persistence/migrations/todo-source-conversation";
import { CODEX_THREAD_TOOL_PACKS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/codex-thread-tool-packs";
import { SUBAGENT_TASK_SHAPE_SCHEMA_VERSION } from "../../src/server/persistence/migrations/subagent-task-shape";
import { AGENT_SECRET_REQUESTS_SCHEMA_VERSION } from "../../src/server/persistence/migrations/agent-secret-requests";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const notificationColumns = ["quota_warnings_enabled", "quota_warning_threshold", "notify_only_in_background"];
const telemetryColumns = ["model", "activity", "usage_json", "tool_use_count", "duration_ms"];
const taskShapeColumns = ["task_kind", "background", "command", "effort", "activity_id", "model_source", "steps_json"];
const watcherTriggers = [
  "watcher_links_active_limit",
  "watcher_links_detached_final",
  "watcher_links_watched_delete",
];
const contextPacketTriggers = [
  "conversation_context_packets_immutable",
  "conversation_context_packets_consume_once",
  "conversation_context_packets_discard_source_drafts",
  "conversation_context_packets_draft_limit",
];

const nonUniqueCustomAgentHandles = `
  CREATE TABLE custom_agents_loose AS SELECT * FROM custom_agents;
  DROP TABLE custom_agents;
  ALTER TABLE custom_agents_loose RENAME TO custom_agents;
  CREATE INDEX custom_agents_position_idx ON custom_agents(position ASC, id ASC);
  CREATE INDEX custom_agents_handle_idx ON custom_agents(handle);
  CREATE TRIGGER custom_agents_count_limit
    BEFORE INSERT ON custom_agents
    WHEN (SELECT COUNT(*) FROM custom_agents) >= 40
    BEGIN
      SELECT RAISE(ABORT, 'custom agent count limit exceeded');
    END;
`;

function narrowAgentContextReadAccess(database: Database.Database, version: number): void {
  const access = version >= 99 ? "'own', 'referenced', 'approved', 'watched'" : "'own', 'referenced', 'approved'";
  const table = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'agent_context_reads'")
    .get() as { sql: string };
  const narrowed = table.sql
    .replace(/CHECK \(access IN \([^)]*\)\)/u, `CHECK (access IN (${access}))`)
    .replace(/^CREATE TABLE "?agent_context_reads"?/u, "CREATE TABLE agent_context_reads_narrowed");
  const indexes = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'agent_context_reads' AND sql IS NOT NULL")
    .all() as Array<{ sql: string }>;
  database.pragma("foreign_keys = OFF");
  database.exec(`
    ${narrowed};
    INSERT INTO agent_context_reads_narrowed SELECT * FROM agent_context_reads;
    DROP TABLE agent_context_reads;
    ALTER TABLE agent_context_reads_narrowed RENAME TO agent_context_reads;
    ${indexes.map(({ sql }) => `${sql};`).join("\n")}
  `);
  database.pragma("foreign_keys = ON");
}

const queueItemColumns = [
  "queue_position",
  "queue_held",
  "kind",
  "created_by",
  "creation_source",
  "device_id",
  "steer_follow_up_of_run_id",
  "edit_revision",
  "edited_at",
  "creation_digest",
  "dispatch_ordinal",
  "run_id",
  "delivery_mode",
  "steer_when_ready_run_id",
  "selection_json",
  "follows_thread_selection",
];

function labelSchema(database: Database.Database, version: number): void {
  if (version < WATCHER_LIVE_DELIVERY_SCHEMA_VERSION) database.exec("ALTER TABLE watcher_links DROP COLUMN steer_during_turn");
  if (version < WORKTREE_SETUP_SCHEMA_VERSION) {
    database.exec(`
      DROP INDEX conversation_worktree_setup_incomplete_idx;
      ALTER TABLE projects DROP COLUMN worktree_setup_json;
      ALTER TABLE conversation_worktree_ownership DROP COLUMN setup_failure;
      ALTER TABLE conversation_worktree_ownership DROP COLUMN setup_state;
      ALTER TABLE conversation_worktree_ownership DROP COLUMN setup_attempt;
      ALTER TABLE conversation_worktree_ownership DROP COLUMN setup_digest;
    `);
  }
  if (version < REVIEW_TEAMS_SCHEMA_VERSION) {
    database.exec(`
      DROP TABLE review_team_runs;
      DROP TABLE review_teams;
    `);
  }
  if (version < PULL_REQUEST_FOLLOWS_SCHEMA_VERSION) {
    database.exec(`
      DROP TRIGGER pull_request_follows_detach;
      DROP TABLE pull_request_follows;
    `);
  }
  if (version < CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION) {
    database.exec(`
      DROP TRIGGER conversation_group_context_insert;
      DROP TRIGGER conversation_group_context_join;
      DROP TRIGGER conversation_group_context_leave;
      DROP TRIGGER conversation_group_context_delete;
      DROP TABLE conversation_group_assignments;
      DROP TABLE conversation_group_contexts;
    `);
  }
  if (version < PROJECT_PROFILES_SCHEMA_VERSION) {
    database.exec("DROP TABLE project_profile_projects; DROP TABLE project_profiles;");
  }
  if (version < CONVERSATION_GROUPS_SCHEMA_VERSION) {
    database.exec(`
      DROP INDEX conversations_group_idx;
      ALTER TABLE conversations DROP COLUMN group_order;
      ALTER TABLE conversations DROP COLUMN group_name;
      ALTER TABLE conversations DROP COLUMN group_id;
    `);
  }
  if (version < CONVERSATION_ERP_BUILD_POLICIES_SCHEMA_VERSION) {
    database.exec("DROP TABLE conversation_erp_build_policies");
  }
  if (version < CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION) {
    database.exec(`
      DROP TRIGGER conversations_lineage_immutable;
      DROP TRIGGER conversations_lineage_paired;
      DROP INDEX conversations_parent_idx;
      ALTER TABLE conversations DROP COLUMN relationship_to_parent;
      ALTER TABLE conversations DROP COLUMN parent_conversation_id;
      ALTER TABLE delegated_tasks DROP COLUMN cancel_requested_at;
      ALTER TABLE delegated_tasks DROP COLUMN cancel_requested_run_id;
      ALTER TABLE agent_turns DROP COLUMN executed_model;
    `);
  }
  if (version < SCHEDULED_TASKS_SCHEMA_VERSION) {
    database.exec(`
      DROP TABLE scheduled_task_runs;
      DROP TABLE scheduled_tasks;
    `);
  }
  if (version < QUEUE_ITEMS_SCHEMA_VERSION) {
    database.exec("DROP INDEX queued_messages_conversation_state_position_idx");
    for (const column of [...queueItemColumns].reverse()) {
      database.exec(`ALTER TABLE queued_messages DROP COLUMN ${column}`);
    }
  }
  if (version < ORCHESTRATION_V2_RECEIPT_STATUS_SCHEMA_VERSION) {
    database.exec(`
      DROP TABLE orchestration_v2_projection_metadata;
      ALTER TABLE orchestration_v2_receipts DROP COLUMN command_type;
      ALTER TABLE orchestration_v2_receipts DROP COLUMN error;
      ALTER TABLE orchestration_v2_receipts DROP COLUMN status;
    `);
  }
  if (version < 127) removeDelegatedTasksFromFixture(database);
  if (version < 123) database.exec(`
    DROP TABLE orchestration_v2_effects;
    DROP TABLE orchestration_v2_receipts;
    DROP TABLE orchestration_v2_entities;
    DROP TABLE orchestration_v2_events;
  `);
  if (version < AGENT_SECRET_REQUESTS_SCHEMA_VERSION) {
    database.exec(`
      DROP TABLE agent_secret_requests;
      ALTER TABLE messages DROP COLUMN secret_request_json;
    `);
  }
  if (version < CUSTOM_AGENTS_SCHEMA_VERSION) {
    database.exec(`
      DROP TABLE custom_agents;
      ALTER TABLE messages DROP COLUMN custom_agent_call_json;
      ALTER TABLE subagent_traces DROP COLUMN custom_agent_id;
    `);
  }
  if (version < SUBAGENT_TASK_SHAPE_SCHEMA_VERSION) {
    for (const column of taskShapeColumns) database.exec(`ALTER TABLE subagent_traces DROP COLUMN ${column}`);
  }
  if (version < CODEX_THREAD_TOOL_PACKS_SCHEMA_VERSION) database.exec("DROP TABLE codex_thread_tool_packs");
  if (version < TODO_SOURCE_CONVERSATION_SCHEMA_VERSION && version >= 96) {
    database.exec("DROP INDEX todos_source_conversation_idx; ALTER TABLE todos DROP COLUMN source_conversation_id");
  }
  if (version < AGENT_CONTEXT_READ_MANAGED_ACCESS_SCHEMA_VERSION && version >= 94) {
    narrowAgentContextReadAccess(database, version);
  }
  if (version < LIBRARY_SCHEMA_VERSION) {
    database.exec(`
      DROP INDEX html_renders_created_idx;
      DROP TABLE saved_answers;
      DROP TABLE library_categories;
    `);
  }
  if (version < DUO_COMPARISON_BRIEFS_SCHEMA_VERSION) database.exec("ALTER TABLE messages DROP COLUMN duo_comparison_json");
  if (version < TURN_SCOPED_INDEXES_SCHEMA_VERSION) {
    database.exec(`
      DROP INDEX activities_turn_idx;
      DROP INDEX messages_turn_idx;
      DROP INDEX agent_reasonings_turn_idx;
      CREATE INDEX activities_conversation_id_idx ON activities(conversation_id, created_at);
      CREATE INDEX messages_conversation_id_idx ON messages(conversation_id);
      CREATE INDEX agent_reasonings_conversation_id_idx ON agent_reasonings(conversation_id, created_at);
    `);
  }
  if (version < 101 && version >= 99) database.exec("ALTER TABLE watcher_links DROP COLUMN read_only");
  if (version < 100) {
    database.exec("DROP INDEX todos_project_idx");
    for (const column of ["due_time", "project_id", "linked_at"]) database.exec(`ALTER TABLE todos DROP COLUMN ${column}`);
  }
  if (version < 99) {
    database.exec(`
      DROP TRIGGER watcher_links_watched_delete;
      DROP TABLE watcher_wakes;
      DROP TABLE watcher_links;
      ALTER TABLE messages DROP COLUMN watcher_note_json;
      ALTER TABLE queued_messages DROP COLUMN watcher_note_json;
    `);
  }
  if (version < 98) database.exec("DROP TABLE conversation_title_locks");
  if (version < 97) database.exec("DROP TABLE restart_continuation_plans");
  if (version < 96) database.exec("DROP TABLE todos");
  if (version < 94) database.exec("DROP TABLE agent_context_reads");
  if (version < 93) database.exec("DROP TABLE html_renders; ALTER TABLE messages DROP COLUMN html_render_json");
  if (version < 92) database.exec("DROP TABLE cli_conversation_imports; DROP INDEX agent_turns_provider_session_before_idx; DROP INDEX agent_turns_provider_session_after_idx; ALTER TABLE agent_turns DROP COLUMN origin");
  if (version < 91) database.exec("ALTER TABLE app_state DROP COLUMN muted_custom_colors");
  if (version < 90) {
    for (const column of telemetryColumns) database.exec(`ALTER TABLE subagent_traces DROP COLUMN ${column}`);
    database.exec("DROP INDEX workspace_runs_conversation_started_idx");
  }
  if (version < 88) {
    for (const column of notificationColumns) database.exec(`ALTER TABLE app_state DROP COLUMN ${column}`);
  }
  database.prepare("DELETE FROM schema_migrations WHERE version > ?").run(version);
}

async function backups(version: number, mutate: (database: Database.Database) => void) {
  const directory = mkdtempSync(join(tmpdir(), "inertia-recovery-columns-"));
  directories.push(directory);
  const databasePath = join(directory, "inertia.sqlite");
  const store = new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false });
  const project = store.createProject("Recovery", directory);
  const conversation = store.createConversation(project.id, "Recovery test");
  store.createMessage(conversation.id, "coherent schema", "user");
  const older = await store.createBackup();
  store.createMessage(conversation.id, "malformed schema", "assistant");
  const newer = await store.createBackup();
  store.close();
  const backupsDirectory = databaseRecoveryPaths(databasePath).backupsDirectory;
  for (const backup of [older, newer]) {
    const database = new Database(join(backupsDirectory, backup.filename));
    labelSchema(database, version);
    if (backup === newer) mutate(database);
    expect(database.pragma("quick_check", { simple: true })).toBe("ok");
    database.close();
  }
  writeFileSync(databasePath, "invalid primary");
  const recovered = new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false });
  const report = recovered.databaseRecoveryReport();
  const messages = recovered.conversationDetail(conversation.id)?.messages.map(({ content }) => content);
  recovered.close();
  return { databasePath, older, newer, report, messages };
}

describe("database health check for settings and subagent columns", () => {
  it.each([
    ...notificationColumns.map((column) => ({ version: 88, sql: `ALTER TABLE app_state DROP COLUMN ${column}` })),
    ...telemetryColumns.map((column) => ({ version: 90, sql: `ALTER TABLE subagent_traces DROP COLUMN ${column}` })),
    { version: 90, sql: "DROP INDEX workspace_runs_conversation_started_idx" },
    { version: 91, sql: "ALTER TABLE app_state DROP COLUMN muted_custom_colors" },
    { version: 92, sql: "DROP TABLE cli_conversation_imports" },
    { version: 92, sql: "ALTER TABLE agent_turns DROP COLUMN origin" },
    { version: 92, sql: "DROP INDEX agent_turns_provider_session_before_idx" },
    { version: 92, sql: "DROP INDEX agent_turns_provider_session_after_idx" },
    { version: 93, sql: "ALTER TABLE messages DROP COLUMN html_render_json" },
    { version: 93, sql: "DROP INDEX html_renders_conversation_idx" },
    { version: 93, sql: "DROP INDEX html_renders_turn_idx" },
    { version: 94, sql: "DROP INDEX agent_context_reads_identity_idx" },
    { version: 94, sql: "DROP INDEX agent_context_reads_target_idx" },
    ...contextPacketTriggers.map((trigger) => ({ version: 95, sql: `DROP TRIGGER ${trigger}` })),
    { version: 96, sql: "ALTER TABLE todos DROP COLUMN note" },
    { version: 96, sql: "DROP INDEX todos_conversation_idx" },
    { version: 97, sql: "ALTER TABLE restart_continuation_plans DROP COLUMN route_identity" },
    { version: 98, sql: "DROP TABLE conversation_title_locks" },
    { version: 99, sql: "ALTER TABLE watcher_links DROP COLUMN events_pending" },
    { version: 99, sql: "ALTER TABLE watcher_wakes DROP COLUMN digest_bytes" },
    { version: 99, sql: "ALTER TABLE watcher_links DROP COLUMN delivery" },
    { version: 99, sql: "ALTER TABLE watcher_links DROP COLUMN findings_total" },
    { version: 99, sql: "ALTER TABLE watcher_wakes DROP COLUMN resolved_by_sequence" },
    { version: 99, sql: "ALTER TABLE watcher_wakes DROP COLUMN commands_declined" },
    { version: 99, sql: "ALTER TABLE messages DROP COLUMN watcher_note_json" },
    { version: 99, sql: "ALTER TABLE queued_messages DROP COLUMN watcher_note_json" },
    { version: 99, sql: "DROP INDEX watcher_links_active_watched_idx" },
    { version: 99, sql: "DROP INDEX watcher_wakes_link_idx" },
    { version: 99, sql: "DROP INDEX watcher_links_project_idx" },
    ...watcherTriggers.map((trigger) => ({ version: 99, sql: `DROP TRIGGER ${trigger}` })),
    { version: 100, sql: "DROP INDEX todos_project_idx" },
    { version: 100, sql: "ALTER TABLE todos DROP COLUMN linked_at" },
    { version: 101, sql: "ALTER TABLE watcher_links DROP COLUMN read_only" },
    ...[
      "activities_turn_idx",
      "messages_turn_idx",
      "agent_reasonings_turn_idx",
      "messages_conversation_created_idx",
      "activities_conversation_created_idx",
      "reasonings_conversation_created_idx",
    ].map((index) => ({ version: TURN_SCOPED_INDEXES_SCHEMA_VERSION, sql: `DROP INDEX ${index}` })),
    { version: DUO_COMPARISON_BRIEFS_SCHEMA_VERSION, sql: "ALTER TABLE messages DROP COLUMN duo_comparison_json" },
    { version: LIBRARY_SCHEMA_VERSION, sql: "ALTER TABLE saved_answers DROP COLUMN excerpt" },
    { version: LIBRARY_SCHEMA_VERSION, sql: "DROP INDEX saved_answers_message_idx" },
    { version: LIBRARY_SCHEMA_VERSION, sql: "DROP INDEX library_categories_name_idx" },
    { version: LIBRARY_SCHEMA_VERSION, sql: "DROP INDEX html_renders_created_idx" },
    { version: LIBRARY_SCHEMA_VERSION, sql: "DROP TRIGGER saved_answers_count_limit" },
    { version: LIBRARY_SCHEMA_VERSION, sql: "DROP TRIGGER library_categories_count_limit" },
    { version: TODO_SOURCE_CONVERSATION_SCHEMA_VERSION, sql: "DROP INDEX todos_source_conversation_idx" },
    { version: CODEX_THREAD_TOOL_PACKS_SCHEMA_VERSION, sql: "DROP INDEX codex_thread_tool_packs_registered_idx" },
    ...taskShapeColumns.map((column) => ({ version: SUBAGENT_TASK_SHAPE_SCHEMA_VERSION, sql: `ALTER TABLE subagent_traces DROP COLUMN ${column}` })),
    { version: ORCHESTRATION_V2_RECEIPT_STATUS_SCHEMA_VERSION, sql: "DROP TABLE orchestration_v2_projection_metadata" },
    ...["status", "error", "command_type"].map((column) => ({ version: ORCHESTRATION_V2_RECEIPT_STATUS_SCHEMA_VERSION,
      sql: `ALTER TABLE orchestration_v2_receipts DROP COLUMN ${column}` })),
    { version: QUEUE_ITEMS_SCHEMA_VERSION, sql: "DROP INDEX queued_messages_conversation_state_position_idx" },
    { version: QUEUE_ITEMS_SCHEMA_VERSION, sql: "ALTER TABLE queued_messages DROP COLUMN selection_json" },
    { version: QUEUE_ITEMS_SCHEMA_VERSION, sql: "ALTER TABLE queued_messages DROP COLUMN creation_digest" },
    { version: SCHEDULED_TASKS_SCHEMA_VERSION, sql: "DROP TABLE scheduled_task_runs" },
    { version: SCHEDULED_TASKS_SCHEMA_VERSION, sql: "ALTER TABLE scheduled_tasks DROP COLUMN fresh_session" },
    { version: SCHEDULED_TASKS_SCHEMA_VERSION, sql: "DROP INDEX scheduled_tasks_due_idx" },
    { version: SCHEDULED_TASKS_SCHEMA_VERSION, sql: "DROP TRIGGER scheduled_tasks_project_limit" },
    { version: CUSTOM_AGENTS_SCHEMA_VERSION, sql: "ALTER TABLE custom_agents DROP COLUMN skills_json" },
    { version: CUSTOM_AGENTS_SCHEMA_VERSION, sql: "DROP INDEX custom_agents_position_idx" },
    { version: CUSTOM_AGENTS_SCHEMA_VERSION, sql: "DROP TRIGGER custom_agents_count_limit" },
    { version: CUSTOM_AGENTS_SCHEMA_VERSION, sql: nonUniqueCustomAgentHandles },
    { version: CUSTOM_AGENTS_SCHEMA_VERSION, sql: "ALTER TABLE messages DROP COLUMN custom_agent_call_json" },
    { version: CUSTOM_AGENTS_SCHEMA_VERSION, sql: "ALTER TABLE subagent_traces DROP COLUMN custom_agent_id" },
    { version: AGENT_SECRET_REQUESTS_SCHEMA_VERSION, sql: "ALTER TABLE agent_secret_requests DROP COLUMN provider_id" },
    { version: AGENT_SECRET_REQUESTS_SCHEMA_VERSION, sql: "DROP INDEX agent_secret_requests_status_expiry_idx" },
    { version: AGENT_SECRET_REQUESTS_SCHEMA_VERSION, sql: "DROP INDEX agent_secret_requests_conversation_idx" },
    { version: AGENT_SECRET_REQUESTS_SCHEMA_VERSION, sql: "ALTER TABLE messages DROP COLUMN secret_request_json" },
    { version: CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION, sql: "DROP TRIGGER conversations_lineage_paired" },
    { version: CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION, sql: "DROP TRIGGER conversations_lineage_immutable" },
    { version: CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION, sql: "DROP INDEX conversations_parent_idx" },
    { version: CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION, sql: "ALTER TABLE delegated_tasks DROP COLUMN cancel_requested_run_id" },
    { version: CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION, sql: "ALTER TABLE agent_turns DROP COLUMN executed_model" },
    { version: CONVERSATION_GROUPS_SCHEMA_VERSION, sql: "DROP INDEX conversations_group_idx" },
    { version: CONVERSATION_GROUPS_SCHEMA_VERSION, sql: "ALTER TABLE conversations DROP COLUMN group_name" },
    { version: SUBAGENT_TASK_SHAPE_SCHEMA_VERSION, sql: "DROP INDEX subagent_traces_turn_order_idx" },
    { version: PROJECT_PROFILES_SCHEMA_VERSION, sql: "ALTER TABLE project_profiles DROP COLUMN updated_at" },
    { version: PROJECT_PROFILES_SCHEMA_VERSION, sql: "ALTER TABLE project_profile_projects DROP COLUMN position" },
    { version: PROJECT_PROFILES_SCHEMA_VERSION, sql: "DROP INDEX project_profiles_position_idx" },
    { version: PROJECT_PROFILES_SCHEMA_VERSION, sql: "DROP INDEX project_profile_projects_project_idx" },
    { version: PROJECT_PROFILES_SCHEMA_VERSION, sql: "DROP TRIGGER project_profiles_count_limit" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "ALTER TABLE conversation_group_contexts DROP COLUMN decisions" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "ALTER TABLE conversation_group_assignments DROP COLUMN owner" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "DROP INDEX conversation_group_assignments_group_idx" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "DROP TRIGGER conversation_group_context_insert" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "DROP TRIGGER conversation_group_context_join" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "DROP TRIGGER conversation_group_context_leave" },
    { version: CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION, sql: "DROP TRIGGER conversation_group_context_delete" },
    { version: PULL_REQUEST_FOLLOWS_SCHEMA_VERSION, sql: "ALTER TABLE pull_request_follows DROP COLUMN status_json" },
    { version: PULL_REQUEST_FOLLOWS_SCHEMA_VERSION, sql: "DROP INDEX pull_request_follows_due_idx" },
    { version: PULL_REQUEST_FOLLOWS_SCHEMA_VERSION, sql: "DROP INDEX pull_request_follows_identity_idx" },
    { version: PULL_REQUEST_FOLLOWS_SCHEMA_VERSION, sql: "DROP TRIGGER pull_request_follows_detach" },
    { version: REVIEW_TEAMS_SCHEMA_VERSION, sql: "ALTER TABLE review_teams DROP COLUMN revision" },
    { version: REVIEW_TEAMS_SCHEMA_VERSION, sql: "DROP INDEX review_team_runs_active_idx; ALTER TABLE review_team_runs DROP COLUMN report_json" },
    { version: REVIEW_TEAMS_SCHEMA_VERSION, sql: "DROP INDEX review_team_runs_conversation_idx" },
    { version: REVIEW_TEAMS_SCHEMA_VERSION, sql: "DROP INDEX review_team_runs_active_idx" },
    { version: REVIEW_TEAMS_SCHEMA_VERSION, sql: "DROP TRIGGER review_teams_limit" },
    { version: REVIEW_TEAMS_SCHEMA_VERSION, sql: "DROP TRIGGER review_team_runs_retention" },
    { version: WORKTREE_SETUP_SCHEMA_VERSION, sql: "ALTER TABLE projects DROP COLUMN worktree_setup_json" },
    { version: WORKTREE_SETUP_SCHEMA_VERSION, sql: "DROP INDEX conversation_worktree_setup_incomplete_idx; ALTER TABLE conversation_worktree_ownership DROP COLUMN setup_state" },
    { version: WORKTREE_SETUP_SCHEMA_VERSION, sql: "DROP INDEX conversation_worktree_setup_incomplete_idx" },
    { version: WATCHER_LIVE_DELIVERY_SCHEMA_VERSION, sql: "ALTER TABLE watcher_links DROP COLUMN steer_during_turn" },
  ])("skips a schema $version backup after $sql", async ({ version, sql }) => {
    const { older, report, messages } = await backups(version, (database) => database.exec(sql));
    expect(report).toMatchObject({ outcome: "restored", restoredBackup: older.filename, invalidBackupsSkipped: 1 });
    expect(messages).toEqual(["coherent schema"]);
  });

  it.each([...Array.from({ length: AGENT_SECRET_REQUESTS_SCHEMA_VERSION - 87 }, (_, index) => 87 + index), 129,
    ORCHESTRATION_V2_RECEIPT_STATUS_SCHEMA_VERSION, QUEUE_ITEMS_SCHEMA_VERSION, SCHEDULED_TASKS_SCHEMA_VERSION,
    CONVERSATION_SUBAGENT_LINEAGE_SCHEMA_VERSION, CONVERSATION_GROUPS_SCHEMA_VERSION, PROJECT_PROFILES_SCHEMA_VERSION,
    CONVERSATION_GROUP_CONTEXT_SCHEMA_VERSION,
    PULL_REQUEST_FOLLOWS_SCHEMA_VERSION,
    REVIEW_TEAMS_SCHEMA_VERSION,
    WORKTREE_SETUP_SCHEMA_VERSION,
    WATCHER_LIVE_DELIVERY_SCHEMA_VERSION,
  ])("restores a complete schema %i backup and upgrades it", async (version) => {
    const { databasePath, newer, report, messages } = await backups(version, () => undefined);
    expect(report).toMatchObject({ outcome: "restored", restoredBackup: newer.filename, invalidBackupsSkipped: 0 });
    expect(messages).toEqual(["coherent schema", "malformed schema"]);
    const upgraded = new Database(databasePath, { readonly: true });
    expect((upgraded.prepare("SELECT MAX(version) AS version FROM schema_migrations").get() as { version: number }).version)
      .toBe(CURRENT_DATABASE_SCHEMA_VERSION);
    upgraded.close();
  });

  it("rejects a backup missing a settings column during off-thread validation", async () => {
    const directory = mkdtempSync(join(tmpdir(), "inertia-recovery-columns-"));
    directories.push(directory);
    const databasePath = join(directory, "inertia.sqlite");
    new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false }).close();
    const primary = new Database(databasePath);
    primary.exec("ALTER TABLE app_state DROP COLUMN notify_only_in_background");
    const manager = new DatabaseBackupManager(primary, databasePath);
    await expect(manager.createBackup()).rejects.toThrow(/failed validation/u);
    primary.close();
  });

  it("rejects a backup whose custom agent handles are not unique during off-thread validation", async () => {
    const directory = mkdtempSync(join(tmpdir(), "inertia-recovery-columns-"));
    directories.push(directory);
    const databasePath = join(directory, "inertia.sqlite");
    new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false }).close();
    const primary = new Database(databasePath);
    primary.exec(nonUniqueCustomAgentHandles);
    const manager = new DatabaseBackupManager(primary, databasePath);
    await expect(manager.createBackup()).rejects.toThrow(/failed validation/u);
    primary.close();
  });

  it.each([...contextPacketTriggers, ...watcherTriggers])("rejects a backup missing %s during off-thread validation", async (trigger) => {
    const directory = mkdtempSync(join(tmpdir(), "inertia-recovery-columns-"));
    directories.push(directory);
    const databasePath = join(directory, "inertia.sqlite");
    new RuntimeStore(databasePath, directory, { recoverInterruptedRuns: false }).close();
    const primary = new Database(databasePath);
    primary.exec(`DROP TRIGGER ${trigger}`);
    const manager = new DatabaseBackupManager(primary, databasePath);
    await expect(manager.createBackup()).rejects.toThrow(/failed validation/u);
    primary.close();
  });
});
