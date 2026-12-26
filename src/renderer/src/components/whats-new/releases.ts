import { Gauge, ListTree, MessageSquareText, PanelLeft, SlidersHorizontal, UsersRound, type LucideIcon } from "lucide-react";
import {
  compareReleaseVersions,
  RELEASE_HIGHLIGHT_VERSIONS,
  type ReleaseHighlightVersion,
} from "@shared/release-highlights";

import type { WhatsNewActionId } from "./actions";
import { ComposerVignette } from "./vignettes/ComposerVignette";
import { EnvironmentVignette } from "./vignettes/EnvironmentVignette";
import { GroupsVignette } from "./vignettes/GroupsVignette";
import { ProfilesVignette } from "./vignettes/ProfilesVignette";
import { SettingsVignette } from "./vignettes/SettingsVignette";
import { SidebarVignette } from "./vignettes/SidebarVignette";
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
  highlights: readonly ReleaseHighlight[];
  also: readonly string[];
}

export interface ReleaseShowcase extends ReleaseShowcaseContent {
  version: string;
}

const SHOWCASES: Record<ReleaseHighlightVersion, ReleaseShowcaseContent> = {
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
        id: "composer",
        icon: MessageSquareText,
        title: "A calmer composer",
        body: "The message box keeps branch, mode, model, reasoning, access and context in one quiet row along its lower edge. A status pill above it shows what the chat does and needs.",
        points: [
          "While an agent works, the pill shows a timer and the send button becomes Stop.",
          "Approvals open in the pill. Their buttons wait a moment before they respond, and focus starts on Decline.",
          "Answer a question with the keys 1 to 9.",
          "Secrets, usage limits, connection trouble and notices use the same pill.",
        ],
        visual: ComposerVignette,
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
