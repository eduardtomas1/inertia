import { Layers, Plus } from "lucide-react";

import {
  VignetteBadge,
  VignetteChip,
  VignettePill,
  VignettePointer,
  VignetteRow,
  VignetteStage,
  VignetteSurface,
  type VignetteTone,
} from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";

type ProfileId = "all" | "work" | "home";

type ProfilesScene =
  | "all"
  | "reach-work"
  | "press-work"
  | "work"
  | "work-quiet"
  | "press-home"
  | "home"
  | "home-quiet"
  | "press-all"
  | "all-named";

interface ProfilesState {
  profile: ProfileId;
  named: boolean;
  over?: ProfileId;
  pressed?: boolean;
}

interface ProjectRow {
  name: string;
  mark: string;
  tone: VignetteTone;
  count: number;
  profile: Exclude<ProfileId, "all">;
}

const PROJECTS: readonly ProjectRow[] = [
  { name: "storefront", mark: "SF", tone: "amber", count: 5, profile: "work" },
  { name: "billing", mark: "BL", tone: "blue", count: 3, profile: "work" },
  { name: "recipes", mark: "RC", tone: "green", count: 2, profile: "home" },
  { name: "garden-log", mark: "GL", tone: "violet", count: 4, profile: "home" },
];

const PROFILES: Record<ProfileId, { label: string; snoozed: number; needsYou: boolean }> = {
  all: { label: "All projects", snoozed: 3, needsYou: true },
  work: { label: "Work", snoozed: 1, needsYou: false },
  home: { label: "Home", snoozed: 2, needsYou: true },
};

const CHIP_ORDER: readonly ProfileId[] = ["all", "work", "home"];
const CHIP_Y = 178;
const chipX = (id: ProfileId): number => 12 + CHIP_ORDER.indexOf(id) * 28 + 10;
const AWAY = { x: 250, y: 84 };

const STATES: Record<ProfilesScene, ProfilesState> = {
  all: { profile: "all", named: false },
  "reach-work": { profile: "all", named: false, over: "work" },
  "press-work": { profile: "all", named: false, over: "work", pressed: true },
  work: { profile: "work", named: true, over: "work" },
  "work-quiet": { profile: "work", named: false, over: "home" },
  "press-home": { profile: "work", named: false, over: "home", pressed: true },
  home: { profile: "home", named: true, over: "home" },
  "home-quiet": { profile: "home", named: false, over: "all" },
  "press-all": { profile: "home", named: false, over: "all", pressed: true },
  "all-named": { profile: "all", named: true },
};

export const PROFILES_TIMELINE: VignetteTimeline<ProfilesScene> = {
  scenes: [
    ["all", 1_300],
    ["reach-work", 560],
    ["press-work", 170],
    ["work", 1_500],
    ["work-quiet", 720],
    ["press-home", 170],
    ["home", 1_500],
    ["home-quiet", 720],
    ["press-all", 170],
    ["all-named", 1_200],
  ],
  still: "work",
};

function ProfileMark({ id }: { id: ProfileId }): React.JSX.Element {
  return id === "all" ? <Layers size={14} /> : <>{PROFILES[id].label.charAt(0)}</>;
}

const CHIP_TONES: Record<ProfileId, VignetteTone | undefined> = {
  all: undefined,
  work: "amber",
  home: "violet",
};

export function ProfilesVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(PROFILES_TIMELINE, playing);
  const state = STATES[scene];
  const profile = PROFILES[state.profile];
  const rows = PROJECTS.filter((project) => state.profile === "all" || project.profile === state.profile);
  const pointer = state.over ? { x: chipX(state.over), y: CHIP_Y } : AWAY;
  return (
    <VignetteStage name="profiles" scene={scene}>
      <div className="vg-reel">
        <VignetteSurface height={204}>
          <div key={state.profile} className="vg-profile-list">
            {rows.map((project) => (
              <VignetteRow
                key={project.name}
                className="is-compact"
                lead={<VignetteBadge tone={project.tone}>{project.mark}</VignetteBadge>}
                title={project.name}
                meta={project.count}
              />
            ))}
            <span className="vg-profile-section">Snoozed<small>{profile.snoozed}</small></span>
          </div>
          <span className="vg-profile-label">
            <VignettePill shown={state.named}>
              <VignetteChip tone={CHIP_TONES[state.profile]}><ProfileMark id={state.profile} /></VignetteChip>
              <b>{profile.label}</b>
            </VignettePill>
          </span>
          <div className="vg-profile-chips">
            {CHIP_ORDER.map((id) => (
              <VignetteChip
                key={id}
                tone={CHIP_TONES[id]}
                active={state.profile === id}
                pressed={state.pressed === true && state.over === id}
                dot={state.profile !== id && PROFILES[id].needsYou}
              >
                <ProfileMark id={id} />
              </VignetteChip>
            ))}
            <VignetteChip><Plus size={14} /></VignetteChip>
          </div>
          <VignettePointer {...pointer} pressed={state.pressed} />
        </VignetteSurface>
      </div>
    </VignetteStage>
  );
}
