/**
 * The one catalog of short feature explanations and their synthetic demos.
 * The first-run guide tours some of them; per-surface help opens the one
 * for the surface it sits on. Longer explanations live in HELP_TOPICS.
 */
export type GuideTopicId =
  | "split"
  | "work"
  | "duo"
  | "ship"
  | "limits"
  | "keys"
  | "report"
  | "projects"
  | "diagnostics";

export interface GuideTopic {
  title: string;
  /** One sentence; {search} and {newChat} become the current shortcuts. */
  detail: string;
}

export const GUIDE_TOPICS: Readonly<Record<GuideTopicId, GuideTopic>> = {
  split: {
    title: "Split view",
    detail: "Drag a chat onto the workspace to split it, up to four chats at once.",
  },
  work: {
    title: "Sidebar",
    detail: "The sidebar lists chats under Needs you, Idle and Working, and a chat waiting on you shows its command or question under the title.",
  },
  duo: {
    title: "Duo",
    detail: "Send one brief to two agents, then let a third model judge the results.",
  },
  ship: {
    title: "Review and ship",
    detail: "Mark reviewed hunks, commit the files you choose and open a pull request.",
  },
  limits: {
    title: "Limits",
    detail: "See each account's remaining quota and next reset at a glance.",
  },
  keys: {
    title: "Shortcuts",
    detail: "Press {search} to search everything and {newChat} for a new chat.",
  },
  report: {
    title: "Report an issue",
    detail: "Describe the problem, preview the exact public issue, and nothing reaches GitHub until you choose Create on GitHub.",
  },
  projects: {
    title: "Projects",
    detail: "A project is a folder Inertia works in; its chats, Git tools and worktrees all start from it.",
  },
  diagnostics: {
    title: "Diagnostics",
    detail: "Incidents say what failed, how serious it was and how it ended, and stay on this device unless you export them.",
  },
};
