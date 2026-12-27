import type { WatcherLinkView } from "@shared/watcher";

export function attachedWatcherIds(
  links: readonly Pick<WatcherLinkView, "status" | "watcherConversationId">[] | undefined,
): ReadonlySet<string> {
  return new Set((links ?? [])
    .filter(({ status }) => status !== "detached")
    .map(({ watcherConversationId }) => watcherConversationId));
}
