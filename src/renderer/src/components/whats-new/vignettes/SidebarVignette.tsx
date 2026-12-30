import type { SidebarThreadStatus, SidebarThreadView } from "../../../utils/sidebarModel";
import type { ActivityRowContext } from "../../sidebar/ActivityThreadRow";
import { VignetteStage } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import { vignetteChat, vignetteProject, vignetteRowContext } from "./sidebarFixtures";
import { VignetteWorkList, vignetteWorkItems, type VignetteWorkItem } from "./VignetteWorkList";
import type { VignetteProps } from "./vignetteProps";

type SidebarScene = "working" | "asks" | "resumed" | "finished";

const STOREFRONT = vignetteProject("Storefront", "blue");
const HANDBOOK = vignetteProject("Handbook", "violet");
const MOBILE = vignetteProject("Mobile app", "green");
const PROJECTS = [STOREFRONT, HANDBOOK, MOBILE];

function list(redirectStatus: SidebarThreadStatus, phoneDone: boolean): { items: VignetteWorkItem[]; context: ActivityRowContext } {
  const redirect = vignetteChat("Fix the sign-in redirect", STOREFRONT, redirectStatus, 2);
  const pricing = vignetteChat("Draft the pricing page", HANDBOOK, "input", 18, "claude");
  const phone = vignetteChat("Test on a phone", MOBILE, phoneDone ? "idle" : "working", 1, "cursor");
  const chats: SidebarThreadView[] = [
    redirect,
    pricing,
    vignetteChat("Tidy the changelog", HANDBOOK, "idle", 190),
    phoneDone ? { ...phone, unread: true } : phone,
  ];
  return {
    items: vignetteWorkItems(chats),
    context: vignetteRowContext(chats, PROJECTS, [
      [redirect, "git push origin fix/sign-in-redirect"],
      [pricing, "Which plan should the page lead with?"],
    ]),
  };
}

const LISTS: Record<SidebarScene, ReturnType<typeof list>> = {
  working: list("working", false),
  asks: list("approval", false),
  resumed: list("working", false),
  finished: list("working", true),
};

export const SIDEBAR_STILL_LIST = LISTS.asks;

export const SIDEBAR_TIMELINE: VignetteTimeline<SidebarScene> = {
  scenes: [
    ["working", 1_600],
    ["asks", 2_600],
    ["resumed", 1_500],
    ["finished", 2_600],
  ],
  still: "asks",
};

export function SidebarVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(SIDEBAR_TIMELINE, playing);
  const { items, context } = LISTS[scene];
  return (
    <VignetteStage name="sidebar" scene={scene}>
      <div className="vg-work-pane">
        <VignetteWorkList items={items} context={context} playing={playing} />
      </div>
    </VignetteStage>
  );
}
