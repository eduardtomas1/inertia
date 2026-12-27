import { isWorkingSignal, workSignal, type SidebarThreadView } from "../../utils/sidebarModel";
import type { SidebarAuroraActivity } from "./SidebarAurora";

export function sidebarAuroraActivity(threads: Iterable<SidebarThreadView>): SidebarAuroraActivity {
  let working = false;
  for (const thread of threads) {
    if (thread.conversation.archivedAt !== null || thread.hidden) continue;
    const signal = workSignal(thread);
    if (thread.needsAttention && !thread.settled && (signal === "approval" || signal === "input" || signal === "failed")) {
      return "attention";
    }
    if (isWorkingSignal(signal)) working = true;
  }
  return working ? "working" : "idle";
}
