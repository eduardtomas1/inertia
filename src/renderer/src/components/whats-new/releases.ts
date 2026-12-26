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
    headline: "Groups, profiles and a calmer workspace",
    summary: "The sidebar sorts chats by what they need, groups keep related chats together, and profiles switch between sets of projects.",
    highlights: [
      {
        id: "sidebar",
        icon: PanelLeft,
        title: "A sidebar sorted by what needs you",
        body: "The sidebar lists open chats in three sections: Needs you, Idle and Working. A chat moves between them as its state changes.",
        points: [
          "A dot marks a chat that needs you or is working. An idle chat has none.",
          "When a chat waits on an approval or a question, the command or question shows under its title.",
          "Snoozed and settled chats sit in folded sections at the end.",
          "Search opens from an icon in the header.",
        ],
        visual: SidebarVignette,
      },
      {
        id: "groups",
        icon: ListTree,
        title: "Chat groups",
        body: "Keep chats from different projects together under one heading in the sidebar. Drag a chat in or out, and fold the group when it can wait.",
        points: [
          "A group moves to Needs you when one of its chats needs you.",
          "Rename, pin, snooze, settle or ungroup from the heading’s menu.",
          "Agents can put a chat in a group too.",
        ],
        visual: GroupsVignette,
        action: "create-group",
      },
      {
        id: "profiles",
        icon: UsersRound,
        title: "Profiles",
        body: "A profile is a named, coloured set of projects. Choose one at the bottom of the sidebar and the list shows only chats from those projects.",
        points: [
          "Switch with a click, a keyboard shortcut, or a two-finger swipe on macOS.",
          "A dot on a profile marks a chat there that is working, waiting for you, failed or unread.",
        ],
        visual: ProfilesVignette,
        action: "new-profile",
      },
      {
        id: "composer",
        icon: MessageSquareText,
        title: "A calmer composer",
        body: "The message box sits over a quiet footer with one chip each for branch, model, reasoning, access and mode. One status pill above it shows what the chat is doing and what it needs.",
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
        body: "Chat details now shows what is left of the usage limits that apply to the chat’s model and how full the context is, under the branch and its changes.",
        points: [
          "The Context row has a button to compact the chat’s history.",
          "When a usage limit stops a chat, the pill offers to resume at reset or continue with another model.",
        ],
        visual: EnvironmentVignette,
      },
      {
        id: "settings",
        icon: SlidersHorizontal,
        title: "Settings as a page",
        body: "Settings is now a page with one list of categories. Each category shows its current value, so you can see how things are set before opening anything.",
        points: [
          "Press / to search settings from any category.",
          "Search keeps what you typed while you move around Settings.",
        ],
        visual: SettingsVignette,
        action: "open-settings",
      },
    ],
    also: [
      "Key and model problems on API-key routes appear in the status pill.",
      "Updated dependencies.",
    ],
  },
};

export const RELEASE_SHOWCASES: readonly ReleaseShowcase[] = [...RELEASE_HIGHLIGHT_VERSIONS]
  .sort((left, right) => compareReleaseVersions(right, left))
  .map((version) => ({ version, ...SHOWCASES[version] }));
