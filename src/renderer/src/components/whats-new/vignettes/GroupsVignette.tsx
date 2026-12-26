import { ChevronDown, Ellipsis, ListTree } from "lucide-react";

import {
  VignetteBadge,
  VignetteCount,
  VignettePointer,
  VignetteRow,
  VignetteStage,
  VignetteStatus,
  VignetteSurface,
  type VignetteStatusState,
  type VignetteTone,
} from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";

type GroupsScene =
  | "rest"
  | "reach"
  | "lift"
  | "carry"
  | "drop"
  | "settled"
  | "fold"
  | "folded"
  | "reset";

type ChatId = "redirect" | "notes" | "ios" | "changelog";

interface GroupsState {
  order: readonly ChatId[];
  members: readonly ChatId[];
  count: number;
  hover?: ChatId | "heading";
  lifted?: ChatId;
  folded?: boolean;
  pointer: { x: number; y: number; pressed?: boolean };
}

const HEADING_Y = 6;
const FIRST_ROW_Y = 36;
const ROW_PITCH = 40;
const ROW_CENTER = 19;
const AWAY = { x: 262, y: 96 };

const rowY = (slot: number): number => FIRST_ROW_Y + slot * ROW_PITCH;
const overRow = (slot: number): { x: number; y: number } => ({ x: 176, y: rowY(slot) + ROW_CENTER });
const OVER_HEADING = { x: 14, y: HEADING_Y + 12 };

const CHATS: Record<ChatId, {
  title: string;
  status: VignetteStatusState;
  time: string;
  project: string;
  mark: string;
  tone: VignetteTone;
}> = {
  redirect: { title: "Fix the sign-in redirect", status: "needs", time: "2m", project: "web", mark: "WB", tone: "amber" },
  notes: { title: "Write the release notes", status: "idle", time: "1h", project: "docs", mark: "DC", tone: "violet" },
  ios: { title: "Test on a phone", status: "working", time: "now", project: "mobile", mark: "MB", tone: "blue" },
  changelog: { title: "Tidy the changelog", status: "done", time: "3h", project: "docs", mark: "DC", tone: "violet" },
};

const APART: readonly ChatId[] = ["redirect", "notes", "ios", "changelog"];
const TOGETHER: readonly ChatId[] = ["redirect", "ios", "notes", "changelog"];
const PAIR: readonly ChatId[] = ["redirect", "notes"];
const TRIO: readonly ChatId[] = ["redirect", "ios", "notes"];

const STATES: Record<GroupsScene, GroupsState> = {
  rest: { order: APART, members: PAIR, count: 2, pointer: AWAY },
  reach: { order: APART, members: PAIR, count: 2, hover: "ios", pointer: overRow(2) },
  lift: { order: APART, members: PAIR, count: 2, lifted: "ios", pointer: { ...overRow(2), pressed: true } },
  carry: { order: TOGETHER, members: TRIO, count: 2, lifted: "ios", pointer: { ...overRow(1), pressed: true } },
  drop: { order: TOGETHER, members: TRIO, count: 3, hover: "ios", pointer: overRow(1) },
  settled: { order: TOGETHER, members: TRIO, count: 3, pointer: AWAY },
  fold: { order: TOGETHER, members: TRIO, count: 3, hover: "heading", pointer: { ...OVER_HEADING, pressed: true } },
  folded: { order: TOGETHER, members: TRIO, count: 3, folded: true, pointer: AWAY },
  reset: { order: APART, members: PAIR, count: 2, pointer: AWAY },
};

export const GROUPS_TIMELINE: VignetteTimeline<GroupsScene> = {
  scenes: [
    ["rest", 1_200],
    ["reach", 650],
    ["lift", 380],
    ["carry", 760],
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
  const state = STATES[scene];
  const lastMember = [...state.order].reverse().find((id) => state.members.includes(id) && id !== state.lifted);
  const loose = state.order.filter((id) => !state.members.includes(id));
  return (
    <VignetteStage name="groups" scene={scene}>
      <div className="vg-reel">
        <VignetteSurface height={204}>
          <div className={`vg-group-heading${state.hover === "heading" ? " is-hover" : ""}${state.folded ? " is-folded" : ""}`}>
            <ChevronDown size={14} className="vg-group-chevron" />
            <ListTree size={14} />
            <span className="vg-group-name">Launch week</span>
            <i className="vg-group-cue" />
            <VignetteCount value={state.count} />
            <Ellipsis size={14} />
          </div>
          {state.order.map((id, slot) => {
            const chat = CHATS[id];
            const member = state.members.includes(id);
            const hidden = member && Boolean(state.folded);
            return (
              <VignetteRow
                key={id}
                y={state.folded && !member ? rowY(loose.indexOf(id)) : rowY(slot)}
                member={member}
                last={id === lastMember}
                hover={state.hover === id}
                lifted={state.lifted === id}
                hidden={hidden}
                strong={chat.status === "needs"}
                lead={<VignetteStatus state={chat.status} />}
                title={chat.title}
                meta={chat.time}
                detail={<><VignetteBadge tone={chat.tone}>{chat.mark}</VignetteBadge>{chat.project}</>}
              />
            );
          })}
          <VignettePointer {...state.pointer} />
        </VignetteSurface>
      </div>
    </VignetteStage>
  );
}
