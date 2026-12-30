import {
  ClipboardList, Eye, Gauge, GitBranch, GitPullRequest, ListTree, MessageSquareText, Mic,
  Monitor, PanelLeft, PawPrint, SlidersHorizontal, UsersRound, type LucideIcon,
} from "lucide-react";
import {
  compareReleaseVersions,
  RELEASE_HIGHLIGHT_VERSIONS,
  type ReleaseHighlightVersion,
} from "@shared/release-highlights";

import type { WhatsNewActionId } from "./actions";
import {
  BriefVignette, ComputerUseVignette, DictationVignette, FollowVignette,
  MascotVignette, ReviewVignette, WatcherVignette, WorktreeVignette,
} from "./vignettes/WorkflowVignettes";
import { EnvironmentVignette } from "./vignettes/EnvironmentVignette";
import { GroupsVignette } from "./vignettes/GroupsVignette";
import { ProfilesVignette } from "./vignettes/ProfilesVignette";
import { SettingsVignette } from "./vignettes/SettingsVignette";
import { SidebarVignette } from "./vignettes/SidebarVignette";
import { StatusVignette } from "./vignettes/StatusVignette";
import type { Vignette } from "./vignettes/vignetteProps";
import "./vignettes/Vignettes.css";

export interface ReleaseHighlight {
  id: string;
  icon: LucideIcon;
  title: string;
  body: string;
  points: readonly string[];
  visual: Vignette;
  action?: WhatsNewActionId;
}

interface ReleaseShowcaseContent {
  headline: string;
  summary: string;
  recapVersion?: ReleaseHighlightVersion;
  highlights: readonly ReleaseHighlight[];
  also: readonly string[];
}

export interface ReleaseShowcase extends ReleaseShowcaseContent {
  version: string;
}

const SHOWCASES: Record<ReleaseHighlightVersion, ReleaseShowcaseContent> = {
  "0.0.98": {
    headline: "Review changes as you work",
    summary: "Share a brief across chats, catch mistakes while an agent works and follow a pull request through review.",
    recapVersion: "0.0.97",
    highlights: [
      {
        id: "watcher",
        icon: Eye,
        title: "Live feedback from a watcher",
        body: "A watcher can flag a problem while the main agent is still working. Choose Live to send findings as they arrive.",
        points: [
          "If the agent cannot take a note mid-turn, the note waits for the next turn.",
          "Keep Manual to choose what to send, or use After turn to wait until the agent finishes.",
          "Review the last turn works even while that turn is running.",
        ],
        visual: WatcherVignette,
      },
      {
        id: "brief",
        icon: ClipboardList,
        title: "A shared brief for a chat group",
        body: "Open Group brief from a group heading. Write down the goal and decisions, then give each chat an owner, a branch or a pull request.",
        points: [
          "The brief stays local to the group, even when its chats span projects.",
          "Choose the details to share and preview them before adding them to a draft.",
        ],
        visual: BriefVignette,
        action: "create-group",
      },
      {
        id: "reviews",
        icon: UsersRound,
        title: "Review one diff with a team",
        body: "In Changes, choose Review with team. Save up to six reviewers with their own roles, models and effort levels.",
        points: [
          "Check the files you will share. Each reviewer gets the same diff with tools disabled.",
          "Compare reports and draft fixes for the findings you select. If the diff changes, review it again first.",
        ],
        visual: ReviewVignette,
      },
      {
        id: "follow",
        icon: GitPullRequest,
        title: "Follow a pull request in chat",
        body: "Choose Follow this PR in Confidence. After the first check, new blockers move the chat to Needs you.",
        points: [
          "See failed required checks, requested changes, unresolved reviews and merge conflicts.",
          "Open the evidence or draft a request for the agent. You decide when to send it.",
        ],
        visual: FollowVignette,
      },
      {
        id: "worktree",
        icon: GitBranch,
        title: "Set up new worktrees",
        body: "In Project settings, choose a saved action to run when you create a worktree. Check the command before you trust it.",
        points: [
          "Queued messages wait for setup to finish. Drafts stay in the composer.",
          "If setup fails, the chat and worktree stay in place. Check what ran before you retry or continue without setup.",
        ],
        visual: WorktreeVignette,
      },
      {
        id: "dictation",
        icon: Mic,
        title: "Dictate a draft offline",
        body: "Click the microphone to download a speech model. Click again to record, then choose Finish to transcribe. On Windows, dictation requires the x64 build.",
        points: [
          "Audio stays in memory on your computer. Press Escape to discard the recording.",
          "Read and edit the text before sending. Right-click the microphone to choose a model or language.",
        ],
        visual: DictationVignette,
      },
      {
        id: "computer-use",
        icon: Monitor,
        title: "Let an agent use the desktop",
        body: "On Windows and macOS, enable Computer use for a project to let an agent work in apps and check the result on screen.",
        points: [
          "Hide private windows first. Anything visible on a shared display may reach the provider.",
          "In Supervised mode, check whether the agent wants access to one window or the whole desktop before you approve.",
        ],
        visual: ComputerUseVignette,
      },
      {
        id: "mascot",
        icon: PawPrint,
        title: "Nine new desktop mascots",
        body: "Open Settings, then Notifications and Desktop mascot. Preview the new characters and pick one to show when a chat needs you.",
        points: [
          "Click the bubble to open the chat, or pin a chat to follow it.",
          "Turn on Status only to hide names, messages and previews while sharing your screen.",
        ],
        visual: MascotVignette,
        action: "open-settings",
      },
    ],
    also: [
      "The sidebar shows each chat’s current provider again. Look below the time, on the right of the project name.",
      "Preview a pull request with its template, screenshots and measurements. Check revision tells you if either branch has moved.",
      "Confidence distinguishes the checks GitHub requires from the additional checks in a strict review.",
      "Use the index on the left edge of a chat to preview a prompt and its answer, then jump back to that turn.",
    ],
  },
  "0.0.97": {
    headline: "Chat groups, profiles and a new sidebar",
    summary: "Chats that need you come first, related chats stay together, and a profile shows one set of projects at a time.",
    highlights: [
      {
        id: "sidebar",
        icon: PanelLeft,
        title: "A sidebar sorted by what needs you",
        body: "Open chats are listed under Needs you, Idle and Working, in that order. A chat outside a group moves as its state changes.",
        points: [
          "Needs you holds chats that wait for an answer, hit a problem or have something new to read.",
          "A waiting chat shows its command or question under the title.",
          "New chat and Search have their own rows at the top.",
        ],
        visual: SidebarVignette,
      },
      {
        id: "groups",
        icon: ListTree,
        title: "Chat groups across projects",
        body: "Keep related chats under one heading, even from different projects. Drag a chat in or out, and fold the group when it can wait.",
        points: [
          "A group stays in Idle, even while its chats work, until one of them needs you.",
          "Shift-click to select several chats. Pin, snooze or settle them, or a whole group, with one Undo.",
          "Agents can group chats too.",
        ],
        visual: GroupsVignette,
        action: "create-group",
      },
      {
        id: "profiles",
        icon: UsersRound,
        title: "Profiles for sets of projects",
        body: "Save projects that belong together as a profile. Choose it at the bottom of the sidebar to see only their chats.",
        points: [
          "Tasks and Schedules follow the profile you choose.",
          "A dot on another profile means a chat there needs you or is working.",
          "Switch with a click, a keyboard shortcut, or a two-finger swipe on macOS.",
        ],
        visual: ProfilesVignette,
        action: "new-profile",
      },
      {
        id: "status",
        icon: MessageSquareText,
        title: "What a chat needs, in one place",
        body: "A pill above the message box shows what the chat is doing and what it needs from you. It opens into a panel when there is something to answer.",
        points: [
          "While an agent works, the pill shows a timer and the send button becomes Stop.",
          "Approvals open in the pill. Their buttons wait a moment before they respond, and focus starts on Decline.",
          "Answer a question with the keys 1 to 9.",
          "Secrets, usage limits, connection trouble and notices use the same pill.",
        ],
        visual: StatusVignette,
      },
      {
        id: "environment",
        icon: Gauge,
        title: "Limits at a glance",
        body: "Chat details now shows what is left of the usage limits for the chat’s model, and how full its context is.",
        points: [
          "Where the provider supports it, a button in the Context row compacts the chat’s history.",
          "When a usage limit stops a chat, the pill offers to resume at reset or continue with another model.",
        ],
        visual: EnvironmentVignette,
      },
      {
        id: "settings",
        icon: SlidersHorizontal,
        title: "Settings in one searchable list",
        body: "Settings opens on a list of categories with their current values, so you can check how things are set without opening them.",
        points: [
          "Press / to search from any category, and Escape to step back.",
          "Search keeps what you typed while you move around Settings.",
        ],
        visual: SettingsVignette,
        action: "open-settings",
      },
    ],
    also: [
      "A long chat returns to the message you were reading after you visit Settings, Tasks, Schedules or the Library.",
      "Inertia uses much less processor time while an answer streams, which helps most when several chats run at once.",
      "Codex, Claude Code, Kimi Code, Pi and OpenCode were checked against their current versions.",
    ],
  },
};

export const RELEASE_SHOWCASES: readonly ReleaseShowcase[] = [...RELEASE_HIGHLIGHT_VERSIONS]
  .sort((left, right) => compareReleaseVersions(right, left))
  .map((version) => ({ version, ...SHOWCASES[version] }));
