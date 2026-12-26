import type { ProjectProfile } from "@shared/project-profiles";

import { projectStatusRollups } from "../../../utils/profileStatus";
import { ALL_PROJECTS, resolveWorkScope, workScopeIncludes, type WorkScopeSelection } from "../../../utils/workScope";
import { ActivityThreadRow } from "../../sidebar/ActivityThreadRow";
import { ProfileChips, ProfileLabelPill } from "../../sidebar/ProfileChipRow";
import { VignettePointer, VignetteStage, type VignettePoint } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import { VIGNETTE_NOW, vignetteChat, vignetteProject, vignetteRowContext } from "./sidebarFixtures";
import type { VignetteProps } from "./vignetteProps";

type ProfilesScene = "all" | "reach-writing" | "press-writing" | "writing" | "reach-work" | "press-work" | "work" | "reset";

interface ProfilesState {
  selection: WorkScopeSelection;
  pointer: VignettePoint;
}

const STOREFRONT = vignetteProject("Storefront", "blue");
const HANDBOOK = vignetteProject("Handbook", "violet");
const MOBILE = vignetteProject("Mobile app", "green");
const PROJECTS = [STOREFRONT, HANDBOOK, MOBILE];

const CHATS = [
  vignetteChat("Fix the sign-in redirect", STOREFRONT, "approval", 2),
  vignetteChat("Draft the pricing page", HANDBOOK, "idle", 18),
  vignetteChat("Test on a phone", MOBILE, "working", 1),
  vignetteChat("Write the release notes", HANDBOOK, "idle", 64),
];

function profile(name: string, color: ProjectProfile["color"], position: number, projectIds: string[]): ProjectProfile {
  const createdAt = new Date(VIGNETTE_NOW).toISOString();
  return { id: `whats-new:${name}`, name, color, position, projectIds, createdAt, updatedAt: createdAt };
}

const WORK = profile("Work", "blue", 0, [STOREFRONT.id, MOBILE.id]);
const WRITING = profile("Writing", "violet", 1, [HANDBOOK.id]);
const PROFILES = [WORK, WRITING];

const CONTEXT = vignetteRowContext(CHATS, PROJECTS);
const ROLLUPS = projectStatusRollups(CHATS, VIGNETTE_NOW);
const nothing = (): void => undefined;

const IN_WORK: WorkScopeSelection = { kind: "profile", profileId: WORK.id };
const IN_WRITING: WorkScopeSelection = { kind: "profile", profileId: WRITING.id };
const AWAY: VignettePoint = { x: 220, y: -70 };
const OVER_WORK: VignettePoint = { x: 40, y: 20 };
const OVER_WRITING: VignettePoint = { x: 68, y: 20 };

const STATES: Record<ProfilesScene, ProfilesState> = {
  all: { selection: ALL_PROJECTS, pointer: AWAY },
  "reach-writing": { selection: ALL_PROJECTS, pointer: OVER_WRITING },
  "press-writing": { selection: ALL_PROJECTS, pointer: { ...OVER_WRITING, pressed: true } },
  writing: { selection: IN_WRITING, pointer: OVER_WRITING },
  "reach-work": { selection: IN_WRITING, pointer: OVER_WORK },
  "press-work": { selection: IN_WRITING, pointer: { ...OVER_WORK, pressed: true } },
  work: { selection: IN_WORK, pointer: OVER_WORK },
  reset: { selection: ALL_PROJECTS, pointer: AWAY },
};

export const PROFILES_TIMELINE: VignetteTimeline<ProfilesScene> = {
  scenes: [
    ["all", 1_300],
    ["reach-writing", 600],
    ["press-writing", 240],
    ["writing", 1_900],
    ["reach-work", 500],
    ["press-work", 240],
    ["work", 1_900],
    ["reset", 500],
  ],
  still: "writing",
};

export function ProfilesVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(PROFILES_TIMELINE, playing);
  const { selection, pointer } = STATES[scene];
  const scope = resolveWorkScope(selection, PROJECTS, PROFILES);
  const shown = CHATS.filter(({ conversation }) => workScopeIncludes(scope, conversation.projectId));
  return (
    <VignetteStage name="profiles" scene={scene}>
      <div className="vg-sidebar">
        <div className="vg-sidebar-list" key={scope.key}>
          {shown.map(({ conversation }, index) => (
            <ActivityThreadRow
              key={conversation.id}
              conversation={conversation}
              position={index + 1}
              setSize={shown.length}
              sectionId="recent"
              context={CONTEXT}
            />
          ))}
        </div>
        <ProfileLabelPill scope={scope} />
        <div className="vg-sidebar-footer">
          <ProfileChips scope={scope} profiles={PROFILES} rollups={ROLLUPS} disabled={false} onSelect={nothing} />
          <VignettePointer {...pointer} />
        </div>
      </div>
    </VignetteStage>
  );
}
