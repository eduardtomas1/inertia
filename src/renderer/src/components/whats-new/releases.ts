import { Gauge, ListTree, MessageSquareText, SlidersHorizontal, UsersRound, type LucideIcon } from "lucide-react";
import {
  compareReleaseVersions,
  RELEASE_HIGHLIGHT_VERSIONS,
  type ReleaseHighlightVersion,
} from "@shared/release-highlights";

import type { WhatsNewActionId } from "../../utils/whatsNew";
import { ComposerVignette } from "./vignettes/ComposerVignette";
import { EnvironmentVignette } from "./vignettes/EnvironmentVignette";
import { GroupsVignette } from "./vignettes/GroupsVignette";
import { ProfilesVignette } from "./vignettes/ProfilesVignette";
import { SettingsVignette } from "./vignettes/SettingsVignette";
import type { Vignette } from "./vignettes/vignetteProps";
import "./vignettes/Vignettes.css";

export interface ReleaseHighlightAction {
  id: WhatsNewActionId;
  label: string;
}

export interface ReleaseHighlight {
  id: string;
  icon: LucideIcon;
  title: string;
  body: string;
  points: readonly string[];
  visual: Vignette;
  action?: ReleaseHighlightAction;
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
    summary: "Keep related chats together, move between sets of projects, and find each control where you expect it.",
    highlights: [
      {
        id: "groups",
        icon: ListTree,
        title: "Chat groups",
        body: "Keep chats from different projects together under one heading in the sidebar. Drag a chat in or out, and collapse the group when it can wait.",
        points: [
          "The heading counts the chats it holds.",
          "Rename, pin, snooze, settle or ungroup from its menu.",
          "Agents can organize chats into groups too.",
        ],
        visual: GroupsVignette,
        action: { id: "create-group", label: "Create a group" },
      },
      {
        id: "profiles",
        icon: UsersRound,
        title: "Profiles",
        body: "A profile is a named, coloured set of projects. Choose one at the bottom of the sidebar and the list and its counts follow.",
        points: [
          "Switch with a click, the keyboard, or a two-finger swipe on macOS.",
          "A dot on a profile means something in it needs you.",
        ],
        visual: ProfilesVignette,
        action: { id: "new-profile", label: "New profile" },
      },
      {
        id: "composer",
        icon: MessageSquareText,
        title: "A calmer composer",
        body: "Branch, model, reasoning and access each have their own control, so nothing sits behind another.",
        points: [
          "A clear stop button, and a working indicator with a timer.",
          "Approvals and questions sit above the composer and take number keys.",
          "Dictation shows a live waveform while you speak.",
        ],
        visual: ComposerVignette,
      },
      {
        id: "environment",
        icon: Gauge,
        title: "Limits at a glance",
        body: "The environment panel now shows what is left of your Session, Weekly and Context allowances, beside the checkout, branch and changes.",
        points: [
          "When a limit is reached, a notice offers to resume at reset.",
          "The surface launcher lists only what can be opened.",
        ],
        visual: EnvironmentVignette,
      },
      {
        id: "settings",
        icon: SlidersHorizontal,
        title: "Settings as a page",
        body: "Settings opens beside the sidebar as one list. Each category shows its current value, so you can see how things are set before opening anything.",
        points: [
          "Search covers every setting.",
        ],
        visual: SettingsVignette,
        action: { id: "open-settings", label: "Open Settings" },
      },
    ],
    also: [
      "Sidebar rows are denser, two lines each, under Needs you, Idle and Working.",
      "Provider errors appear once, in the conversation.",
      "Approval and question cards are cleaner and easier to scan.",
      "Under the hood: dependency and provider updates, and faster, steadier everyday work.",
    ],
  },
};

export const RELEASE_SHOWCASES: readonly ReleaseShowcase[] = [...RELEASE_HIGHLIGHT_VERSIONS]
  .sort((left, right) => compareReleaseVersions(right, left))
  .map((version) => ({ version, ...SHOWCASES[version] }));
