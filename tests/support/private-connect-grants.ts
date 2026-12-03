import {
  PRIVATE_CONNECT_RUNTIME_GRANT_LIMITS,
  type PrivateConnectRuntimeGrant,
} from "../../src/shared/private-connect/runtime-grants";

export function normalizePrivateConnectRuntimeGrants(
  grants: readonly PrivateConnectRuntimeGrant[],
): PrivateConnectRuntimeGrant[] {
  const byProject = new Map<string, PrivateConnectRuntimeGrant>();
  for (const grant of grants) {
    const projectId = grant.projectId.trim();
    if (!projectId) continue;
    const existing = byProject.get(projectId);
    const conversationIds = new Set(
      existing?.conversationIds ?? [],
    );
    for (const conversationId of grant.conversationIds) {
      const trimmed = conversationId.trim();
      if (trimmed) conversationIds.add(trimmed);
    }
    byProject.set(projectId, {
      projectId,
      conversationIds: [...conversationIds]
        .sort()
        .slice(0, PRIVATE_CONNECT_RUNTIME_GRANT_LIMITS.conversationsPerProject),
      includeFutureConversations: Boolean(
        existing?.includeFutureConversations || grant.includeFutureConversations,
      ),
      legacyProjectWide: Boolean(
        existing?.legacyProjectWide || grant.legacyProjectWide,
      ),
    });
  }
  return [...byProject.values()]
    .sort((left, right) => left.projectId.localeCompare(right.projectId, "en"))
    .slice(0, PRIVATE_CONNECT_RUNTIME_GRANT_LIMITS.projects);
}

export function privateConnectRuntimeGrantsFromProjectIds(
  projectIds: readonly string[],
): PrivateConnectRuntimeGrant[] {
  return normalizePrivateConnectRuntimeGrants(projectIds.map((projectId) => ({
    projectId,
    conversationIds: [],
    includeFutureConversations: false,
    legacyProjectWide: true,
  })));
}
