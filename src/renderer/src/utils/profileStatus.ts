import { SIGNAL_URGENCY, workSignal, type SidebarThreadView, type SidebarWorkSectionId, type WorkSignal } from "./sidebarModel";
import { groupWorkThreads } from "./sidebarSections";

export type ProfileSignal = "approval" | "input" | "failed" | "working" | "unread";

export interface ProfileStatusRollup {
  approval: number;
  input: number;
  failed: number;
  working: number;
  unread: number;
}

const LIVE_SECTIONS: ReadonlySet<SidebarWorkSectionId> = new Set(["needs-you", "idle", "working"]);
const EMPTY_ROLLUP: ProfileStatusRollup = Object.freeze({ approval: 0, input: 0, failed: 0, working: 0, unread: 0 });

const PROFILE_SIGNALS: Record<WorkSignal, ProfileSignal> = {
  approval: "approval",
  input: "input",
  failed: "failed",
  limited: "failed",
  working: "working",
  waiting: "working",
  unread: "unread",
};
const PROFILE_URGENCY: readonly ProfileSignal[] = [...new Set(SIGNAL_URGENCY.map((signal) => PROFILE_SIGNALS[signal]))];

export function projectStatusRollups(
  threads: readonly SidebarThreadView[],
  now: number,
): ReadonlyMap<string, ProfileStatusRollup> {
  const byProject = new Map<string, ProfileStatusRollup>();
  for (const section of groupWorkThreads(threads, now)) {
    if (!LIVE_SECTIONS.has(section.id)) continue;
    for (const thread of section.threads) {
      const signal = workSignal(thread);
      if (!signal) continue;
      const projectId = thread.conversation.projectId;
      const rollup = byProject.get(projectId) ?? { ...EMPTY_ROLLUP };
      rollup[PROFILE_SIGNALS[signal]] += 1;
      byProject.set(projectId, rollup);
    }
  }
  return byProject;
}

export function combineStatusRollups(
  byProject: ReadonlyMap<string, ProfileStatusRollup>,
  projectIds: Iterable<string> | null,
): ProfileStatusRollup {
  const combined = { ...EMPTY_ROLLUP };
  for (const projectId of projectIds ?? byProject.keys()) {
    const rollup = byProject.get(projectId);
    if (!rollup) continue;
    for (const signal of PROFILE_URGENCY) combined[signal] += rollup[signal];
  }
  return combined;
}

export function profileSignal(rollup: ProfileStatusRollup): ProfileSignal | null {
  return PROFILE_URGENCY.find((signal) => rollup[signal] > 0) ?? null;
}

export function profileStatusSummary(rollup: ProfileStatusRollup): string {
  const needYou = rollup.approval + rollup.input;
  return [
    needYou > 0 ? `${needYou} ${needYou === 1 ? "needs" : "need"} you` : null,
    rollup.failed > 0 ? `${rollup.failed} failed` : null,
    rollup.unread > 0 ? `${rollup.unread} finished` : null,
    rollup.working > 0 ? `${rollup.working} working` : null,
  ].filter((part): part is string => part !== null).join(" · ");
}
