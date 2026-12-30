import type { CSSProperties } from "react";
import clsx from "clsx";

import type { SidebarThreadView } from "../../../utils/sidebarModel";
import { ActivityThreadRow } from "../../sidebar/ActivityThreadRow";
import { VignettePointer, VignetteStage, type VignettePoint } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import { SIDEBAR_INSET, vignetteChat, vignetteProject, vignetteRowContext } from "./sidebarFixtures";
import { VignetteWorkList, vignetteChatTop, vignetteWorkItems } from "./VignetteWorkList";
import type { VignetteProps } from "./vignetteProps";

type GroupsScene = "rest" | "reach" | "lift" | "carry" | "drop" | "settled" | "fold" | "folded" | "reset";

interface GroupsState {
  joined: boolean;
  lifted: boolean;
  folded: boolean;
  pointer: "away" | "chat" | "heading";
  pressed: boolean;
}

const STOREFRONT = vignetteProject("Storefront", "blue");
const HANDBOOK = vignetteProject("Handbook", "violet");
const MOBILE = vignetteProject("Mobile app", "green");
const GROUP = { id: "whats-new:launch-week", name: "Launch week" };

function member(chat: SidebarThreadView, order: number): SidebarThreadView {
  return { ...chat, conversation: { ...chat.conversation, group: { ...GROUP, order } } };
}

const REDIRECT = member(vignetteChat("Fix the sign-in redirect", STOREFRONT, "approval", 2), 0);
const PHONE = vignetteChat("Test on a phone", MOBILE, "working", 1, "cursor");
const NOTES = member(vignetteChat("Write the release notes", HANDBOOK, "input", 64, "claude"), 2);
const CHANGELOG = vignetteChat("Tidy the changelog", HANDBOOK, "idle", 190);

const APART = [REDIRECT, NOTES, CHANGELOG, PHONE];
const TOGETHER = [REDIRECT, member(PHONE, 1), NOTES, CHANGELOG];
const CONTEXT = vignetteRowContext(APART, [STOREFRONT, HANDBOOK, MOBILE], [
  [REDIRECT, "git push origin fix/sign-in-redirect"],
  [NOTES, "Should the notes mention the new pricing?"],
]);

const AWAY: VignettePoint = { x: 236, y: 300 };
const HEADING_POINT = { x: 22, y: 16 };
const CHAT_POINT = { x: 150, y: 24 };

const STATES: Record<GroupsScene, GroupsState> = {
  rest: { joined: false, lifted: false, folded: false, pointer: "away", pressed: false },
  reach: { joined: false, lifted: false, folded: false, pointer: "chat", pressed: false },
  lift: { joined: false, lifted: true, folded: false, pointer: "chat", pressed: true },
  carry: { joined: true, lifted: true, folded: false, pointer: "chat", pressed: true },
  drop: { joined: true, lifted: false, folded: false, pointer: "chat", pressed: false },
  settled: { joined: true, lifted: false, folded: false, pointer: "away", pressed: false },
  fold: { joined: true, lifted: false, folded: false, pointer: "heading", pressed: true },
  folded: { joined: true, lifted: false, folded: true, pointer: "away", pressed: false },
  reset: { joined: false, lifted: false, folded: false, pointer: "away", pressed: false },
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

export function GroupsVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(GROUPS_TIMELINE, playing);
  const { joined, lifted, folded, pointer, pressed } = STATES[scene];
  const items = vignetteWorkItems(joined ? TOGETHER : APART, folded ? GROUP.id : null, lifted ? APART : undefined);
  const chatTop = vignetteChatTop(items, PHONE);
  const headingTop = items.find(({ kind }) => kind === "group")?.top ?? 0;
  const point = pointer === "away"
    ? AWAY
    : pointer === "chat"
      ? { x: CHAT_POINT.x, y: SIDEBAR_INSET + chatTop + CHAT_POINT.y }
      : { x: HEADING_POINT.x, y: SIDEBAR_INSET + headingTop + HEADING_POINT.y };
  return (
    <VignetteStage name="groups" scene={scene}>
      <div className="vg-work-pane">
        <VignetteWorkList items={items} context={CONTEXT} playing={playing} liftedId={lifted ? PHONE.conversation.id : null} />
        {lifted && (
          <div className="work-drag-lift" style={{ "--vg-y": `${chatTop}px` } as CSSProperties}>
            <div className={clsx("work-drag-lift-row", joined && "is-member")}>
              <ActivityThreadRow conversation={PHONE.conversation} position={1} setSize={1} sectionId="idle" context={CONTEXT} />
            </div>
          </div>
        )}
        <VignettePointer {...point} pressed={pressed} />
      </div>
    </VignetteStage>
  );
}
