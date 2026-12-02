import { z } from "zod";
import { PRIVATE_CONNECT_GRANT_LIMITS } from "./grants";

export const PRIVATE_CONNECT_RUNTIME_GRANT_LIMITS =
  PRIVATE_CONNECT_GRANT_LIMITS;

export interface PrivateConnectRuntimeGrant {
  projectId: string;
  conversationIds: string[];
  includeFutureConversations: boolean;
  legacyProjectWide: boolean;
}

const runtimeEntityId = z.string().trim().min(1).max(200);
export const privateConnectRuntimeGrantSchema = z.object({
  projectId: runtimeEntityId,
  conversationIds: z.array(runtimeEntityId).max(PRIVATE_CONNECT_RUNTIME_GRANT_LIMITS.conversationsPerProject),
  includeFutureConversations: z.boolean(),
  legacyProjectWide: z.boolean(),
}).strict();

export function privateConnectRuntimeGrantAllowsConversation(
  grants: readonly PrivateConnectRuntimeGrant[],
  projectId: string,
  conversationId: string,
): boolean {
  const grant = grants.find((candidate) => candidate.projectId === projectId);
  if (!grant) return false;
  return grant.includeFutureConversations
    || grant.legacyProjectWide
    || grant.conversationIds.includes(conversationId);
}

export function privateConnectRuntimeGrantNamesConversation(
  grants: readonly PrivateConnectRuntimeGrant[],
  projectId: string,
  conversationId: string,
): boolean {
  const grant = grants.find((candidate) => candidate.projectId === projectId);
  return grant?.conversationIds.includes(conversationId) ?? false;
}
