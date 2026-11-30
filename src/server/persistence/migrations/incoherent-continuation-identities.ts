import type { DatabaseMigrationDefinition } from "./catalog";

export const INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION = 133;

export const incoherentContinuationIdentitiesMigration: DatabaseMigrationDefinition = {
  name: "ClearAntigravityCliContinuationsOnAcpChats",
  up: `
    UPDATE conversations
    SET provider_session_id = NULL, continuation_identity_json = NULL
    WHERE provider_session_id IS NOT NULL
      AND continuation_identity_json IS NOT NULL
      AND model_selection_json IS NOT NULL
      AND json_valid(continuation_identity_json)
      AND json_valid(model_selection_json)
      AND json_type(model_selection_json) = 'object'
      AND json_type(continuation_identity_json) = 'object'
      AND json_extract(model_selection_json, '$.harnessId') = 'antigravity-acp'
      AND json_extract(continuation_identity_json, '$.harnessId') = 'antigravity-cli'
      AND json_extract(continuation_identity_json, '$.backendProfileId') IS json_extract(model_selection_json, '$.backendProfileId')
      AND json_extract(continuation_identity_json, '$.backendConfigurationRevision') IS json_extract(model_selection_json, '$.backendConfigurationRevision');
  `,
};
