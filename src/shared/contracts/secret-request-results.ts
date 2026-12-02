import { z } from "zod";

import { SECRET_REQUEST_MAX_ACTIVE, SECRET_REQUEST_STORAGES, isSecretRequestTitle } from "../agent-secrets";

const timestampSchema = z.string().datetime({ offset: true });

const secretRequestListEntrySchema = z.strictObject({
  requestId: z.string().uuid(),
  conversationId: z.string().uuid(),
  conversationTitle: z.string().max(1_000),
  title: z.string().refine(isSecretRequestTitle),
  answeredAt: timestampSchema,
  expiresAt: timestampSchema,
  storage: z.enum(SECRET_REQUEST_STORAGES),
});

const secretRequestDeclineResultSchema = z.strictObject({
  kind: z.literal("secret-request.decline"),
  status: z.literal("declined"),
});

const secretRequestRevokeResultSchema = z.strictObject({
  kind: z.literal("secret-request.revoke"),
  status: z.literal("revoked"),
});

const secretRequestListResultSchema = z.strictObject({
  kind: z.literal("secret-request.list"),
  secrets: z.array(secretRequestListEntrySchema).max(SECRET_REQUEST_MAX_ACTIVE)
    .refine(
      (entries) => new Set(entries.map(({ requestId }) => requestId)).size === entries.length,
      "Secret requests cannot repeat.",
    ),
});

export type SecretRequestListEntry = z.infer<typeof secretRequestListEntrySchema>;
type SecretRequestDeclineResult = z.infer<typeof secretRequestDeclineResultSchema>;
type SecretRequestRevokeResult = z.infer<typeof secretRequestRevokeResultSchema>;
type SecretRequestListResult = z.infer<typeof secretRequestListResultSchema>;
export type SecretRequestCommandResult =
  | SecretRequestDeclineResult
  | SecretRequestRevokeResult
  | SecretRequestListResult;

export const secretRequestResultValidators = {
  "secret-request.decline": (value: unknown) => secretRequestDeclineResultSchema.safeParse(value).success,
  "secret-request.revoke": (value: unknown) => secretRequestRevokeResultSchema.safeParse(value).success,
  "secret-request.list": (value: unknown) => secretRequestListResultSchema.safeParse(value).success,
} as const;
