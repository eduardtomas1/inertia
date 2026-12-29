import type {
  AccessMode,
  AgentGoal,
  AgentActivity,
  AgentReasoning,
  AgentRunState,
  AgentTurnAssociation,
  AgentTurnStatus,
  AppSettings,
  ChatMessage,
  Conversation,
  DiffReviewState,
  InteractionMode,
  Project,
  ProjectGroupingMode,
  ProviderId,
  SubagentModelSource,
  SubagentTaskEffort,
  SubagentTaskKind,
  SubagentTraceStatus,
  ThemePreference,
  ColorThemeId,
  ThreadUsageSnapshot,
  TurnGitArtifactAbsenceReason,
  TurnGitArtifactCompleteness,
  TurnGitArtifactStatus,
  TurnGitPatchState,
  WorkspaceRun,
  DuoDispatchState,
  DuoComparisonState,
  DuoLaunchState,
} from "../../shared/contracts";
import type { ModelBackendDefault } from "../../shared/backend-profile-settings";
import type { ContinuationReasonCode } from "../../shared/continuation-policy";
import type { PersistedProviderMetadata } from "../provider/metadata";

export interface ProjectRow {
  worktree_setup_json?: string | null;
  workspace_kind?: "scratch" | null;
  preferences_json?: string | null;
  id: string;
  name: string;
  path: string;
  normalized_path: string;
  repository_identity: string | null;
  repository_root: string | null;
  repository_relative_path: string;
  grouping_mode: ProjectGroupingMode | null;
  git_repository_limit: number;
  color: string;
  status: Project["status"];
  created_at: string;
  updated_at: string;
}

export interface ConversationRow {
  worktree_setup_json?: string | null;
  id: string;
  project_id: string;
  title: string;
  provider_id: ProviderId;
  model_selection_json: string | null;
  continuation_identity_json: string | null;
  model: string;
  reasoning_effort: string;
  interaction_mode: InteractionMode;
  access_mode: AccessMode;
  status: Conversation["status"];
  attention_kind: Conversation["attentionKind"];
  branch: string | null;
  worktree_path: string | null;
  provider_session_id: string | null;
  archived_at: string | null;
  settled_at: string | null;
  completed_at: string | null;
  last_viewed_at: string | null;
  marked_unread_at?: string | null;
  pinned_at: string | null;
  snoozed_until: string | null;
  parent_conversation_id?: string | null;
  relationship_to_parent?: "subagent" | null;
  group_id?: string | null;
  group_name?: string | null;
  group_order?: number | null;
  created_at: string;
  updated_at: string;
}

export interface ConversationWorktreeOwnershipRow {
  conversation_id: string;
  path: string;
  branch: string | null;
  owns_worktree: 0 | 1;
  creation_state: "external" | "creating" | "created";
  ownership_token: string | null;
  worktree_id: string | null;
  repository_identity: string | null;
  filesystem_identity_json: string | null;
  branch_head: string | null;
}

export interface AgentTurnRow {
  id: string;
  conversation_id: string;
  run_id: string;
  user_message_id: string;
  terminal_assistant_message_id: string | null;
  provider_id: ProviderId;
  model_selection_json: string | null;
  continuation_identity_json: string | null;
  continuation_reason_code: ContinuationReasonCode | null;
  session_recovery_json: string | null;
  harness_id: string;
  backend_profile_id: string;
  model: string;
  model_alias: string | null;
  reasoning_effort: string;
  interaction_mode: InteractionMode;
  access_mode: AccessMode;
  provider_session_before: string | null;
  provider_session_after: string | null;
  requested_at: string;
  started_at: string | null;
  completed_at: string | null;
  suspended_duration_ms: number;
  status: AgentTurnStatus;
  run_state: AgentRunState;
  provider_state: string | null;
  run_state_revision: number;
  terminal_reason: string | null;
  checkpoint_id: string | null;
  usage_start_json: string | null;
  usage_completion_json: string | null;
  configuration_revision: number;
  association: AgentTurnAssociation;
  origin?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PairedLaunchRow {
  id: string;
  status: DuoLaunchState;
  cancel_requested: 0 | 1;
  failure_message: string | null;
  comparison_state: DuoComparisonState | null;
  comparison_planned_conversation_id: string | null;
  comparison_conversation_id: string | null;
  comparison_turn_id: string | null;
  comparison_attempt: number;
  comparison_failure_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface PairedLaunchSideRow {
  launch_id: string;
  ordinal: 0 | 1;
  project_id: string;
  planned_conversation_id: string;
  conversation_id: string | null;
  turn_id: string | null;
  planned_worktree_path: string | null;
  planned_branch: string | null;
  owns_worktree: 0 | 1;
  worktree_creation_state: "pending" | "creating" | "created" | "not-created";
  cleanup_worktree_token: string | null;
  cleanup_worktree_id: string | null;
  cleanup_repository_identity: string | null;
  cleanup_filesystem_identity_json: string | null;
  cleanup_branch_head: string | null;
  worktree_removal_started: 0 | 1;
  worktree_removal_confirmed: 0 | 1;
  worktree_cleanup_outcome: "absent" | "retained" | null;
  worktree_cleanup_topology: "owned" | "conflict" | null;
  cleanup_observed_path: string | null;
  cleanup_observed_branch: string | null;
  cleanup_observed_head: string | null;
  branch_cleanup_outcome: "absent" | "retained" | null;
  dispatch_state: DuoDispatchState;
}

export interface TurnGitArtifactRow {
  id: string;
  turn_id: string;
  conversation_id: string;
  run_id: string;
  repository_identity: string | null;
  worktree_identity: string | null;
  branch: string | null;
  before_checkpoint_id: string | null;
  before_ref: string | null;
  after_ref: string | null;
  before_fingerprint: string | null;
  after_fingerprint: string | null;
  files_json: string;
  insertions: number;
  deletions: number;
  status: TurnGitArtifactStatus;
  completeness: TurnGitArtifactCompleteness;
  patch_state: TurnGitPatchState;
  patch_digest: string | null;
  captured_at: string | null;
  terminal_assistant_message_id: string | null;
  failure_reason: string | null;
  absence_reason: TurnGitArtifactAbsenceReason | null;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  private_connect_device_id?: string | null;
  watcher_note_json?: string | null;
  delegated_completion_json?: string | null;
  duo_comparison_json?: string | null;
  custom_agent_call_json?: string | null;
  compaction_json?: string | null;
  html_render_json?: string | null;
  secret_request_json?: string | null;
  sent_to_user?: number | null;
  id: string;
  conversation_id: string;
  turn_id: string | null;
  role: ChatMessage["role"];
  content: string;
  attachments_json: string;
  created_at: string;
}

export interface ActivityRow {
  id: string;
  conversation_id: string;
  run_id: string;
  turn_id: string | null;
  kind: AgentActivity["kind"];
  title: string;
  detail: string | null;
  status: AgentActivity["status"];
  created_at: string;
}

export interface SubagentTraceRow {
  id: string;
  conversation_id: string;
  run_id: string;
  turn_id: string;
  provider_id: ProviderId;
  provider_task_id: string | null;
  provider_agent_id: string | null;
  parent_trace_id: string | null;
  parent_provider_agent_id: string | null;
  parent_provider_tool_use_id: string | null;
  provider_tool_use_id: string | null;
  provider_role: string | null;
  provider_name: string | null;
  custom_agent_id?: string | null;
  provider_status: string | null;
  status: SubagentTraceStatus;
  is_live: 0 | 1;
  description: string | null;
  progress: string | null;
  result: string | null;
  model: string | null;
  activity: string | null;
  usage_json: string | null;
  tool_use_count: number | null;
  duration_ms: number | null;
  task_kind: SubagentTaskKind;
  background: 0 | 1 | null;
  command: string | null;
  effort: SubagentTaskEffort | null;
  activity_id: string | null;
  model_source: SubagentModelSource | null;
  steps_json: string | null;
  sequence: number;
  created_at: string;
  updated_at: string;
}

export interface CheckpointRow {
  id: string;
  conversation_id: string;
  turn_id: string | null;
  ref: string;
  label: string;
  turn_index: number;
  files_changed: number;
  insertions: number;
  deletions: number;
  created_at: string;
  expired_at?: string | null;
}

export interface AgentPlanRow {
  conversation_id: string;
  run_id: string;
  turn_id: string | null;
  explanation: string | null;
  steps_json: string;
}

export interface AgentGoalRow {
  conversation_id: string;
  source: AgentGoal["source"];
  provider_session_id: string | null;
  objective: string;
  status: AgentGoal["status"];
  token_budget: number | null;
  tokens_used: number | null;
  time_used_seconds: number | null;
  created_at: string;
  updated_at: string;
  synchronized_at: string | null;
}

export interface AgentReasoningRow {
  id: string;
  conversation_id: string;
  run_id: string;
  turn_id: string | null;
  content: string;
  status: AgentReasoning["status"];
  created_at: string;
}

export interface ThreadUsageRow {
  conversation_id: string;
  turn_id: string | null;
  used_tokens: number | null;
  total_processed_tokens: number | null;
  total_processed_scope: ThreadUsageSnapshot["totalProcessedScope"];
  max_tokens: number | null;
  input_tokens: number | null;
  cached_input_tokens: number | null;
  cache_write_input_tokens: number | null;
  output_tokens: number | null;
  reasoning_output_tokens: number | null;
  compacts_automatically: 0 | 1 | null;
  last_request_started_at?: string | null;
  prompt_cache_lifetime_ms?: number | null;
  prompt_cache_source?: string | null;
  updated_at: string;
}

export interface StateRow {
  theme: ThemePreference;
  color_theme: ColorThemeId;
  light_color_theme?: ColorThemeId | null;
  dark_color_theme?: ColorThemeId | null;
  light_custom_color?: string | null;
  dark_custom_color?: string | null;
  muted_custom_colors?: number;
  compact_sidebar: 0 | 1;
  show_timestamps: 0 | 1;
  terminal_font_size: number;
  default_provider: ProviderId;
  default_model: string;
  default_access_mode: AccessMode;
  new_thread_mode: AppSettings["newThreadMode"];
  wrap_diffs: 0 | 1;
  ignore_whitespace: 0 | 1;
  show_thinking: 0 | 1;
  usage_display_mode: AppSettings["usageDisplayMode"];
  interface_scale: AppSettings["interfaceScale"];
  response_density: AppSettings["responseDensity"];
  default_code_wrap: 0 | 1;
  auto_collapse_work_log: 0 | 1;
  show_changed_file_summaries: 0 | 1;
  auto_scroll_to_final_answer: 0 | 1;
  project_grouping: AppSettings["projectGrouping"];
  auto_open_plan: 0 | 1;
  confirm_destructive_actions: 0 | 1;
  desktop_notifications: 0 | 1;
  provider_identity_labels_json: string;
  keybindings_json: string;
  default_reasoning_effort: string;
  default_interaction_mode: InteractionMode;
  codex_binary_path: string;
  discord_release_repository_url: string;
  preferred_editor?: string;
  working_indicator_json?: string | null;
  completion_sound_json?: string | null;
  quota_warnings_enabled?: number;
  quota_warning_threshold?: number;
  notify_only_in_background?: number;
  compact_on_return?: string;
  compact_before_cache_expires?: number;
  claude_auto_compact_window?: number | null;
  codex_auto_compact_token_limit?: number | null;
  delegation_automatic_wakes?: number;
  attachment_storage_gib?: number;
  auto_remove_old_attachments?: number;
  active_project_id: string | null;
  active_conversation_id: string | null;
}

export interface ProviderMetadataCacheRow {
  scope_key: string;
  provider_id: ProviderId;
  harness_id: PersistedProviderMetadata["scope"]["harnessId"];
  backend_profile_id: string;
  model_id: string;
  executable: string | null;
  version: string | null;
  backend_configuration_revision: number;
  auth_state: PersistedProviderMetadata["scope"]["authState"];
  models_json: string;
  models_updated_at: string | null;
  models_last_attempted_at: string | null;
  models_provenance: PersistedProviderMetadata["modelsProvenance"];
  models_stale: 0 | 1;
  rate_limits_json: string;
  rate_limits_updated_at: string | null;
  rate_limits_last_attempted_at: string | null;
  rate_limits_provenance: PersistedProviderMetadata["rateLimitsProvenance"];
  rate_limits_stale: 0 | 1;
}

export interface DiffReviewSummaryRow {
  conversation_id: string;
  fingerprint: string;
  provider_id: ProviderId;
  overall: string;
  files_json: string;
  generated_at: string;
  summary_json: string | null;
}

export interface DiffReviewStateRow {
  conversation_id: string;
  repository_path: string;
  scope: DiffReviewState["scope"];
  path: string;
  hunk_id: string;
  target_fingerprint: string;
  reviewed: 0 | 1;
  stale: 0 | 1;
  updated_at: string;
}

export interface DiffReviewNoteRow {
  id: string;
  conversation_id: string;
  repository_path: string;
  path: string;
  hunk_id: string;
  line_ids_json: string;
  target_fingerprint: string;
  body: string;
  stale: 0 | 1;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceRunRow {
  id: string;
  kind: WorkspaceRun["kind"];
  project_id: string;
  conversation_id: string | null;
  action_id: string | null;
  label: string;
  detail: string | null;
  status: WorkspaceRun["status"];
  attention_state?: WorkspaceRun["attentionState"];
  port: number | null;
  started_at: string;
  finished_at: string | null;
}

export interface ModelBackendProfileRow {
  profile_id: string;
  harness_id: string;
  preset: string;
  protocol: string;
  source: string;
  enabled: 0 | 1;
  configuration_revision: number;
  endpoint_identity: string | null;
  credential_generation: string | null;
  configuration_json: string;
  latest_probe_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface ModelBackendDefaultRow {
  scope: ModelBackendDefault["scope"];
  project_id: string | null;
  selection_json: string;
  updated_at: string;
}
