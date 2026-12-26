import type { CSSProperties } from "react";
import clsx from "clsx";

import { groupUrgentStatus, type SidebarGroupBlock } from "../../../utils/sidebarGroups";
import type { SidebarThreadView } from "../../../utils/sidebarModel";
import { ActivityThreadRow } from "../../sidebar/ActivityThreadRow";
import { WorkGroupHeading } from "../../sidebar/WorkGroupHeading";
import { VignettePointer, VignetteStage, type VignettePoint } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import {
  GROUP_HEADING_PITCH,
  SIDEBAR_INSET,
  SIDEBAR_ROW_PITCH,
  vignetteChat,
  vignetteProject,
  vignetteRowContext,
} from "./sidebarFixtures";
import type { VignetteProps } from "./vignetteProps";

type GroupsScene = "rest" | "reach" | "lift" | "carry" | "drop" | "settled" | "fold" | "folded" | "reset";

interface GroupsState {
  members: readonly SidebarThreadView[];
  loose: readonly SidebarThreadView[];
  carried?: "lifted" | "over-group";
  expanded: boolean;
  pointer: VignettePoint;
}

const STOREFRONT = vignetteProject("Storefront", "blue");
const HANDBOOK = vignetteProject("Handbook", "violet");
const MOBILE = vignetteProject("Mobile app", "green");

const REDIRECT = vignetteChat("Fix the sign-in redirect", STOREFRONT, "approval", 2);
const NOTES = vignetteChat("Write the release notes", HANDBOOK, "idle", 64);
const PHONE = vignetteChat("Test on a phone", MOBILE, "working", 1);
const CHANGELOG = vignetteChat("Tidy the changelog", HANDBOOK, "completed", 190);

const CONTEXT = vignetteRowContext([REDIRECT, NOTES, PHONE, CHANGELOG], [STOREFRONT, HANDBOOK, MOBILE]);
const GROUP = { id: "whats-new:launch-week", name: "Launch week" };

const nothing = (): void => undefined;
const rowTop = (slot: number): number => GROUP_HEADING_PITCH + slot * SIDEBAR_ROW_PITCH;
const overRow = (slot: number): VignettePoint => ({ x: 150, y: SIDEBAR_INSET + rowTop(slot) + 30 });
const AWAY: VignettePoint = { x: 236, y: 250 };
const OVER_HEADING: VignettePoint = { x: 22, y: SIDEBAR_INSET + 16 };

const PAIR = [REDIRECT, NOTES];
const TRIO = [REDIRECT, PHONE, NOTES];
const APART = [PHONE, CHANGELOG];

const STATES: Record<GroupsScene, GroupsState> = {
  rest: { members: PAIR, loose: APART, expanded: true, pointer: AWAY },
  reach: { members: PAIR, loose: APART, expanded: true, pointer: overRow(2) },
  lift: { members: PAIR, loose: APART, carried: "lifted", expanded: true, pointer: { ...overRow(2), pressed: true } },
  carry: { members: PAIR, loose: [CHANGELOG], carried: "over-group", expanded: true, pointer: { ...overRow(1), pressed: true } },
  drop: { members: TRIO, loose: [CHANGELOG], expanded: true, pointer: overRow(1) },
  settled: { members: TRIO, loose: [CHANGELOG], expanded: true, pointer: AWAY },
  fold: { members: TRIO, loose: [CHANGELOG], expanded: true, pointer: { ...OVER_HEADING, pressed: true } },
  folded: { members: TRIO, loose: [CHANGELOG], expanded: false, pointer: AWAY },
  reset: { members: PAIR, loose: APART, expanded: true, pointer: AWAY },
};

export const GROUPS_TIMELINE: VignetteTimeline<GroupsScene> = {
  scenes: [
    ["rest", 1_200],
    ["reach", 650],
    ["lift", 420],
    ["carry", 820],
    ["drop", 520],
    ["settled", 1_700],
    ["fold", 420],
    ["folded", 1_700],
    ["reset", 480],
  ],
  still: "settled",
};

function Row({ chat }: { chat: SidebarThreadView }): React.JSX.Element {
  return <ActivityThreadRow conversation={chat.conversation} position={1} setSize={1} sectionId="recent" context={CONTEXT} />;
}

function Gap(): React.JSX.Element {
  return <div className="work-drag-gap" style={{ height: SIDEBAR_ROW_PITCH - 2 }} />;
}

export function GroupsVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(GROUPS_TIMELINE, playing);
  const { members, loose, carried, expanded, pointer } = STATES[scene];
  const overGroup = carried === "over-group";
  const block: SidebarGroupBlock = {
    key: GROUP.id,
    group: GROUP,
    sectionId: "recent",
    members: [...members],
    more: false,
    differs: { project: true, branch: false, provider: false },
  };
  const memberRows = overGroup ? [members[0]!, null, ...members.slice(1)] : members;
  return (
    <VignetteStage name="groups" scene={scene}>
      <div className="vg-sidebar">
        <WorkGroupHeading
          block={block}
          expanded={expanded}
          active={false}
          dropTarget={overGroup}
          urgentStatus={groupUrgentStatus(members)}
          menuOpen={false}
          menu={null}
          rename={null}
          setMenuTrigger={nothing}
          onToggle={nothing}
          onOpenMenu={undefined}
        />
        {expanded && memberRows.map((chat, index) => (
          <div
            key={chat?.conversation.id ?? "gap"}
            className={clsx("work-group-member", index === memberRows.length - 1 && "is-last")}
          >
            {chat ? <Row chat={chat} /> : <Gap />}
          </div>
        ))}
        {loose.map((chat) => (
          carried === "lifted" && chat === PHONE ? <Gap key="gap" /> : <Row key={chat.conversation.id} chat={chat} />
        ))}
        {carried && (
          <div className="work-drag-lift" style={{ "--vg-y": `${rowTop(overGroup ? 1 : 2)}px` } as CSSProperties}>
            <div className={clsx("work-drag-lift-row", overGroup && "is-member")}>
              <Row chat={PHONE} />
            </div>
          </div>
        )}
        <VignettePointer {...pointer} />
      </div>
    </VignetteStage>
  );
}
