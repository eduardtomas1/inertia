import type Database from "better-sqlite3";

import type { ConversationDetail } from "../../shared/contracts";
import {
  LISTED_AGENT_TRACE_KINDS,
  MAX_LISTED_AGENT_DESCRIPTION_CHARS,
  MAX_LISTED_AGENT_TRACES,
} from "../../shared/listed-agent-traces";
import { subagentTraceFromRow } from "./codecs";
import { cachedStatement } from "./statement-cache";
import type { SubagentTraceRow } from "./rows";

const LISTED_KIND_SQL = LISTED_AGENT_TRACE_KINDS.map((kind) => `'${kind}'`).join(", ");

export function listedAgentTraces(
  database: Database.Database,
  conversationId: string,
): NonNullable<ConversationDetail["agentTraces"]> {
  const rows = cachedStatement(database, `
    SELECT id, conversation_id, run_id, turn_id, provider_id, provider_task_id,
      provider_agent_id, parent_trace_id, parent_provider_agent_id, parent_provider_tool_use_id,
      provider_tool_use_id, provider_role, provider_name, custom_agent_id, provider_status, status, is_live,
      substr(description, 1, ?) AS description, NULL AS progress, NULL AS result, model, NULL AS activity,
      NULL AS usage_json, tool_use_count, duration_ms, task_kind, background, NULL AS command, effort,
      NULL AS activity_id, model_source, NULL AS steps_json, sequence, created_at, updated_at
    FROM subagent_traces
    WHERE conversation_id = ? AND task_kind IN (${LISTED_KIND_SQL})
    ORDER BY created_at DESC, sequence DESC, id DESC
    LIMIT ?
  `).all(MAX_LISTED_AGENT_DESCRIPTION_CHARS, conversationId, MAX_LISTED_AGENT_TRACES) as SubagentTraceRow[];
  return rows.reverse().map(subagentTraceFromRow);
}

export function listedAgentTracesField(
  database: Database.Database,
  conversationId: string,
): Pick<ConversationDetail, "agentTraces"> {
  const agentTraces = listedAgentTraces(database, conversationId);
  return agentTraces.length > 0 ? { agentTraces } : {};
}
