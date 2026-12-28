import type Database from "better-sqlite3";

export function removeProjectSettingsFromLegacyFixture(database: Database.Database): void {
  removeWatcherLinksFromLegacyFixture(database);
  database.exec(`
    DROP TABLE IF EXISTS html_renders;
    DROP TABLE IF EXISTS cli_conversation_imports;
    DROP INDEX IF EXISTS agent_turns_provider_session_before_idx;
    DROP INDEX IF EXISTS agent_turns_provider_session_after_idx;
    DROP TABLE IF EXISTS usage_limited_turns;
    DROP TABLE IF EXISTS usage_limit_resume_plans;
    DROP TABLE IF EXISTS queued_messages;
    ALTER TABLE projects DROP COLUMN preferences_json;
    ALTER TABLE conversations DROP COLUMN marked_unread_at;
    ALTER TABLE app_state DROP COLUMN light_color_theme;
    ALTER TABLE app_state DROP COLUMN dark_color_theme;
    ALTER TABLE app_state DROP COLUMN light_custom_color;
    ALTER TABLE app_state DROP COLUMN dark_custom_color;
    ALTER TABLE app_state DROP COLUMN quota_warnings_enabled;
    ALTER TABLE app_state DROP COLUMN quota_warning_threshold;
    ALTER TABLE app_state DROP COLUMN notify_only_in_background;
    ALTER TABLE app_state DROP COLUMN muted_custom_colors;
    DELETE FROM schema_migrations WHERE version >= 72;
  `);
  const operationColumns = database.pragma("table_info(agent_thread_operations)") as Array<{ name: string }>;
  if ((database.pragma("table_info(messages)") as Array<{ name: string }>).some(({ name }) => name === "html_render_json")) database.exec("ALTER TABLE messages DROP COLUMN html_render_json");
  if ((database.pragma("table_info(agent_turns)") as Array<{ name: string }>).some(({ name }) => name === "origin")) database.exec("ALTER TABLE agent_turns DROP COLUMN origin");
  for (const column of ["target_turn_id", "target_run_id"]) {
    if (operationColumns.some(({ name }) => name === column)) database.exec(`ALTER TABLE agent_thread_operations DROP COLUMN ${column}`);
  }
}

export function removeSubagentLineageFromFixture(database: Database.Database): void {
  database.exec(`
    DROP TRIGGER IF EXISTS conversation_group_context_insert;
    DROP TRIGGER IF EXISTS conversation_group_context_join;
    DROP TRIGGER IF EXISTS conversation_group_context_leave;
    DROP TRIGGER IF EXISTS conversation_group_context_delete;
    DROP TABLE IF EXISTS conversation_group_assignments;
    DROP TABLE IF EXISTS conversation_group_contexts;
    DROP TRIGGER IF EXISTS pull_request_follows_detach;
    DROP TABLE IF EXISTS pull_request_follows;
    DROP TABLE IF EXISTS review_team_runs;
    DROP TABLE IF EXISTS review_teams;
    DROP TABLE IF EXISTS project_profile_projects;
    DROP TABLE IF EXISTS project_profiles;
    DROP TABLE IF EXISTS conversation_erp_build_policies;
    DROP TRIGGER IF EXISTS conversations_lineage_paired;
    DROP TRIGGER IF EXISTS conversations_lineage_immutable;
    DROP INDEX IF EXISTS conversations_parent_idx;
    DROP INDEX IF EXISTS conversation_worktree_setup_incomplete_idx;
    DROP INDEX IF EXISTS conversations_group_idx;
  `);
  for (const [table, column] of [
    ["watcher_links", "steer_during_turn"],
    ["projects", "worktree_setup_json"],
    ["conversation_worktree_ownership", "setup_failure"],
    ["conversation_worktree_ownership", "setup_state"],
    ["conversation_worktree_ownership", "setup_attempt"],
    ["conversation_worktree_ownership", "setup_digest"],
    ["conversations", "group_order"], ["conversations", "group_name"], ["conversations", "group_id"],
    ["conversations", "parent_conversation_id"], ["conversations", "relationship_to_parent"],
    ["delegated_tasks", "cancel_requested_run_id"], ["delegated_tasks", "cancel_requested_at"], ["agent_turns", "executed_model"]] as const) {
    if ((database.pragma(`table_info(${table})`) as Array<{ name: string }>).some(({ name }) => name === column)) {
      database.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
  }
  database.exec("DELETE FROM schema_migrations WHERE version >= 136");
}

export function removeDelegatedTasksFromFixture(database: Database.Database): void {
  removeSubagentLineageFromFixture(database);
  database.exec(`
    DROP TABLE IF EXISTS delegated_task_turns;
    DROP TABLE IF EXISTS delegated_tasks;
    DROP INDEX IF EXISTS queued_messages_delegated_delivery_idx;
    DROP INDEX IF EXISTS agent_thread_operations_client_request_idx;
  `);
  for (const [table, column] of [["messages", "delegated_completion_json"], ["queued_messages", "delegated_completion_json"],
    ["agent_thread_operations", "client_request_key"], ["app_state", "delegation_automatic_wakes"]] as const) {
    if ((database.pragma(`table_info(${table})`) as Array<{ name: string }>).some(({ name }) => name === column)) {
      database.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
  }
  database.exec("DELETE FROM schema_migrations WHERE version >= 127");
}

export function removeOrchestratorV2FromFixture(database: Database.Database): void {
  removeDelegatedTasksFromFixture(database);
  database.exec(`
    DROP TABLE IF EXISTS orchestration_v2_projection_metadata;
    DROP TABLE IF EXISTS orchestration_v2_effects;
    DROP TABLE IF EXISTS orchestration_v2_receipts;
    DROP TABLE IF EXISTS orchestration_v2_entities;
    DROP TABLE IF EXISTS orchestration_v2_events;
  `);
  database.exec("DELETE FROM schema_migrations WHERE version >= 123");
}

export function removeWatcherLinksFromLegacyFixture(database: Database.Database): void {
  removeOrchestratorV2FromFixture(database);
  database.exec(`
    DROP TRIGGER IF EXISTS watcher_links_watched_delete;
    DROP TABLE IF EXISTS watcher_wakes;
    DROP TABLE IF EXISTS watcher_links;
  `);
  for (const table of ["messages", "queued_messages"]) {
    if ((database.pragma(`table_info(${table})`) as Array<{ name: string }>).some(({ name }) => name === "watcher_note_json")) {
      database.exec(`ALTER TABLE ${table} DROP COLUMN watcher_note_json`);
    }
  }
  if ((database.pragma("table_info(messages)") as Array<{ name: string }>).some(({ name }) => name === "duo_comparison_json")) {
    database.exec("ALTER TABLE messages DROP COLUMN duo_comparison_json");
  }
  removeCustomAgentsFromLegacyFixture(database);
  database.exec("DELETE FROM schema_migrations WHERE version >= 99");
}

export function removeCustomAgentsFromLegacyFixture(database: Database.Database): void {
  removeAgentSecretRequestsFromLegacyFixture(database);
  database.exec(`
    DROP TRIGGER IF EXISTS custom_agents_count_limit;
    DROP TABLE IF EXISTS custom_agents;
  `);
  for (const [table, column] of [["messages", "custom_agent_call_json"], ["subagent_traces", "custom_agent_id"]] as const) {
    if ((database.pragma(`table_info(${table})`) as Array<{ name: string }>).some(({ name }) => name === column)) {
      database.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    }
  }
}

export function removeAgentSecretRequestsFromLegacyFixture(database: Database.Database): void {
  database.exec("DROP TABLE IF EXISTS agent_secret_requests");
  if ((database.pragma("table_info(messages)") as Array<{ name: string }>).some(({ name }) => name === "secret_request_json")) {
    database.exec("ALTER TABLE messages DROP COLUMN secret_request_json");
  }
}
