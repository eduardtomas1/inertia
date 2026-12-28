import type { WatcherLinkView } from "@shared/watcher";
import { mostUrgentSignal, needsYou, workSignal, type SidebarThreadView } from "./sidebarModel";

export interface NestedWatcherThreads {
  threads: SidebarThreadView[];
  watchersByParent: ReadonlyMap<string, SidebarThreadView>;
  topLevelWatchers: ReadonlyMap<string, WatcherLinkView>;
}

const NO_WATCHERS: ReadonlyMap<string, WatcherLinkView> = new Map();

const raisedViews = new WeakMap<SidebarThreadView, { watcher: SidebarThreadView; view: SidebarThreadView }>();

function raisedByWatcher(parent: SidebarThreadView, watcher: SidebarThreadView): SidebarThreadView {
  if (!needsYou(watcher) || mostUrgentSignal([parent, watcher]) === workSignal(parent)) return parent;
  const cached = raisedViews.get(parent);
  if (cached?.watcher === watcher) return cached.view;
  const { status, needsAttention, unread, pullRequestAlert } = watcher;
  const view = { ...parent, status, needsAttention, unread, hidden: false, ...(pullRequestAlert ? { pullRequestAlert } : {}) };
  raisedViews.set(parent, { watcher, view });
  return view;
}

export function nestWatcherThreads(
  listed: readonly SidebarThreadView[],
  links: readonly WatcherLinkView[] | undefined,
): NestedWatcherThreads {
  const views = listed.filter(({ conversation }) => conversation.archivedAt === null);
  if (!links?.some(({ status }) => status !== "detached")) {
    return { threads: views, watchersByParent: new Map(), topLevelWatchers: NO_WATCHERS };
  }
  const byId = new Map(views.map((view) => [view.conversation.id, view]));
  const parentByWatcher = new Map<string, string>();
  const topLevelWatchers = new Map<string, WatcherLinkView>();
  for (const link of links) {
    const watcher = byId.get(link.watcherConversationId);
    if (link.status === "detached" || !watcher) continue;
    const parent = link.watchedConversationId ? byId.get(link.watchedConversationId) : undefined;
    const busyUnderSettled = parent?.settled === true && (watcher.status === "working" || watcher.needsAttention);
    if (!parent || busyUnderSettled) {
      topLevelWatchers.set(link.watcherConversationId, link);
      continue;
    }
    parentByWatcher.set(link.watcherConversationId, parent.conversation.id);
  }
  const watchersByParent = new Map<string, SidebarThreadView>();
  const threads: SidebarThreadView[] = [];
  for (const view of views) {
    const parent = parentByWatcher.get(view.conversation.id);
    if (parent && !parentByWatcher.has(parent)) watchersByParent.set(parent, view);
    else threads.push(view);
  }
  return {
    threads: threads.map((thread) => {
      const watcher = watchersByParent.get(thread.conversation.id);
      return watcher ? raisedByWatcher(thread, watcher) : thread;
    }),
    watchersByParent,
    topLevelWatchers,
  };
}

const quietViews = new WeakMap<SidebarThreadView, SidebarThreadView>();

function quietView(view: SidebarThreadView): SidebarThreadView {
  const cached = quietViews.get(view);
  if (cached) return cached;
  const quiet = { ...view, unread: false };
  quietViews.set(view, quiet);
  return quiet;
}

export function withQuietWatchers(
  views: ReadonlyMap<string, SidebarThreadView>,
  links: readonly WatcherLinkView[] | undefined,
): ReadonlyMap<string, SidebarThreadView> {
  let next: Map<string, SidebarThreadView> | undefined;
  for (const link of links ?? []) {
    if (link.status === "detached") continue;
    const view = views.get(link.watcherConversationId);
    if (!view?.unread || view.conversation.markedUnreadAt) continue;
    next ??= new Map(views);
    next.set(link.watcherConversationId, quietView(view));
  }
  return next ?? views;
}
