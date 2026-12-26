import clsx from "clsx";
import {
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Keyboard,
  Palette,
  Search,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-react";

import { VignetteKey, VignettePointer, VignetteStage, VignetteSurface } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";

type SettingsScene =
  | "list"
  | "reach"
  | "press"
  | "category"
  | "choose"
  | "chosen"
  | "leave"
  | "returned"
  | "reset";

type ThemeChoice = "System" | "Light" | "Dark";

interface SettingsState {
  page: "list" | "appearance";
  theme: ThemeChoice;
  hover?: "appearance";
  changed?: boolean;
  pointer: { x: number; y: number; pressed?: boolean };
}

const AWAY = { x: 258, y: 60 };
const OVER_APPEARANCE = { x: 150, y: 112 };
const OVER_DARK = { x: 232, y: 98 };
const OVER_BACK = { x: 16, y: 20 };

const STATES: Record<SettingsScene, SettingsState> = {
  list: { page: "list", theme: "System", pointer: AWAY },
  reach: { page: "list", theme: "System", hover: "appearance", pointer: OVER_APPEARANCE },
  press: { page: "list", theme: "System", hover: "appearance", pointer: { ...OVER_APPEARANCE, pressed: true } },
  category: { page: "appearance", theme: "System", pointer: OVER_APPEARANCE },
  choose: { page: "appearance", theme: "System", pointer: { ...OVER_DARK, pressed: true } },
  chosen: { page: "appearance", theme: "Dark", pointer: OVER_DARK },
  leave: { page: "appearance", theme: "Dark", pointer: { ...OVER_BACK, pressed: true } },
  returned: { page: "list", theme: "Dark", changed: true, pointer: AWAY },
  reset: { page: "list", theme: "System", pointer: AWAY },
};

export const SETTINGS_TIMELINE: VignetteTimeline<SettingsScene> = {
  scenes: [
    ["list", 1_500],
    ["reach", 620],
    ["press", 180],
    ["category", 1_000],
    ["choose", 380],
    ["chosen", 900],
    ["leave", 380],
    ["returned", 2_200],
    ["reset", 480],
  ],
  still: "returned",
};

const THEMES: readonly ThemeChoice[] = ["System", "Light", "Dark"];

export function SettingsVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(SETTINGS_TIMELINE, playing);
  const state = STATES[scene];
  const categories = [
    { id: "general", icon: <SlidersHorizontal size={14} />, label: "General", summary: "Notifications off" },
    { id: "appearance", icon: <Palette size={14} />, label: "Appearance", summary: state.theme },
    { id: "keyboard", icon: <Keyboard size={14} />, label: "Keyboard", summary: "102 shortcuts" },
    { id: "agents", icon: <UserRound size={14} />, label: "Agents", summary: "2 of 6 on" },
    { id: "help", icon: <CircleHelp size={14} />, label: "Help", summary: "Guides, updates" },
  ];
  return (
    <VignetteStage name="settings" scene={scene}>
      <div className="vg-reel">
        <VignetteSurface className="vg-settings" height={216}>
          <div className={clsx("vg-settings-page is-list", state.page === "list" && "is-current")}>
            <span className="vg-settings-title"><b>Settings</b><X size={14} /></span>
            <span className="vg-settings-search"><Search size={14} />Search<VignetteKey>/</VignetteKey></span>
            {categories.map((category) => (
              <span
                key={category.id}
                className={clsx("vg-settings-row", state.hover === category.id && "is-hover")}
              >
                {category.icon}
                <span>{category.label}</span>
                <small
                  key={category.summary}
                  className={clsx(state.changed && category.id === "appearance" && "is-changed")}
                >
                  {category.summary}
                </small>
                <ChevronRight size={14} />
              </span>
            ))}
          </div>
          <div className={clsx("vg-settings-page is-category", state.page === "appearance" && "is-current")}>
            <span className="vg-settings-title"><ChevronLeft size={14} /><b>Appearance</b></span>
            <span className="vg-settings-control">
              <span>Theme</span>
              <span className="vg-settings-segments">
                {THEMES.map((theme) => (
                  <i key={theme} className={clsx(state.theme === theme && "is-selected")}>{theme}</i>
                ))}
              </span>
            </span>
            <span className="vg-settings-control">
              <span>Reduce transparency</span>
              <i className="vg-settings-switch" />
            </span>
          </div>
          <VignettePointer {...state.pointer} />
        </VignetteSurface>
      </div>
    </VignetteStage>
  );
}
