import type { SurfaceHelpId } from "../../utils/surfaceHelp";
import { GUIDE_TOPICS, type GuideTopic, type GuideTopicId } from "./guideTopics";
import { HELP_TOPICS, type HelpEntry } from "./helpTopics";

/**
 * What each surface's help shows: the shared guide topic with its demo, then
 * existing Help entries by reference, so no explanation is written twice.
 */
export const SURFACE_HELP_CONTENT: Readonly<Record<SurfaceHelpId, {
  topic: GuideTopicId;
  entries: ReadonlyArray<readonly [topic: string, entry: string]>;
}>> = {
  ship: { topic: "ship", entries: [["git", "Changes"], ["git", "Commit and push"], ["git", "Pull requests"]] },
  report: { topic: "report", entries: [["support", "Before anything is published"], ["support", "Report this incident"]] },
  projects: { topic: "projects", entries: [["start", "Add a project"], ["start", "Projects and repositories"], ["git", "Branches and worktrees"], ["start", "Remove a project"]] },
  diagnostics: { topic: "diagnostics", entries: [["support", "Reading an incident"], ["support", "What exports leave out"], ["support", "Report this incident"]] },
  duo: { topic: "duo", entries: [["multi", "Duo"]] },
  split: { topic: "split", entries: [["multi", "Split view"], ["multi", "Chat windows"]] },
};

export function surfaceHelp(surface: SurfaceHelpId): { demo: GuideTopicId; topic: GuideTopic; entries: HelpEntry[] } {
  const content = SURFACE_HELP_CONTENT[surface];
  return {
    demo: content.topic,
    topic: GUIDE_TOPICS[content.topic],
    entries: content.entries.flatMap(([topicId, name]) =>
      HELP_TOPICS.find(({ id }) => id === topicId)?.entries.filter((entry) => entry.name === name) ?? []),
  };
}
