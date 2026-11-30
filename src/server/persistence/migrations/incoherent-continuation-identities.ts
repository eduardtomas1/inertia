import type { DatabaseMigrationDefinition } from "./catalog";

export const INCOHERENT_CONTINUATION_IDENTITIES_SCHEMA_VERSION = 133;

export const incoherentContinuationIdentitiesMigration: DatabaseMigrationDefinition = {
  name: "ClearIncoherentConversationContinuationIdentities",
  up: `
    UPDATE conversations
    SET provider_session_id = NULL, continuation_identity_json = NULL
    WHERE provider_session_id IS NOT NULL
      AND continuation_identity_json IS NOT NULL
      AND model_selection_json IS NOT NULL
      AND json_valid(continuation_identity_json)
      AND json_valid(model_selection_json)
      AND json_type(model_selection_json) = 'object'
      AND json_type(model_selection_json, '$.harnessId') = 'text'
      AND json_type(model_selection_json, '$.backendProfileId') = 'text'
      AND json_type(model_selection_json, '$.modelId') = 'text'
      AND json_type(model_selection_json, '$.backendConfigurationRevision') = 'integer'
      AND json_type(continuation_identity_json) = 'object'
      AND (
        json_extract(continuation_identity_json, '$.harnessId') IS NOT json_extract(model_selection_json, '$.harnessId')
        OR json_extract(continuation_identity_json, '$.backendProfileId') IS NOT json_extract(model_selection_json, '$.backendProfileId')
        OR json_extract(continuation_identity_json, '$.backendConfigurationRevision') IS NOT json_extract(model_selection_json, '$.backendConfigurationRevision')
        OR (
          json_extract(continuation_identity_json, '$.modelIdentity') IS NOT NULL
          AND json_extract(continuation_identity_json, '$.modelIdentity') IS NOT json_extract(model_selection_json, '$.modelId')
        )
      );
  `,
};
