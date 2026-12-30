import { Fragment, useRef } from "react";
import clsx from "clsx";

import { useMediaQuery } from "../../../hooks/useMediaQuery";
import { useSidebarIndexMotion } from "../../../hooks/useSidebarIndexMotion";
import {
  sidebarWorkLayoutKey,
  WORK_GROUP_HEIGHT,
  WORK_ROW_HEIGHT,
  WORK_SECTION_HEIGHT,
} from "../../../hooks/useSidebarWorkIndex";
import type { SidebarGroupBlock } from "../../../utils/sidebarGroups";
import { mostUrgentSignal, type SidebarThreadView, type SidebarWorkSectionId } from "../../../utils/sidebarModel";
import { groupWorkThreads, type SidebarWorkSection } from "../../../utils/sidebarSections";
import { ActivityThreadRow, type ActivityRowContext } from "../../sidebar/ActivityThreadRow";
import { WorkGroupHeading } from "../../sidebar/WorkGroupHeading";
import { WorkSectionHeading } from "../../sidebar/WorkIndexSection";
import { VIGNETTE_NOW } from "./sidebarFixtures";

const ROW_GAP = 2;

export type VignetteWorkItem = { id: string; top: number } & (
  | { kind: "section"; section: SidebarWorkSection; count: number }
  | { kind: "group"; block: SidebarGroupBlock; count: number; expanded: boolean }
  | {
      kind: "chat";
      chat: SidebarThreadView;
      sectionId: SidebarWorkSectionId;
      position: number;
      setSize: number;
      member: { block: SidebarGroupBlock; last: boolean } | null;
    }
);

const nothing = (): void => undefined;

function vignetteCounts(chats: readonly SidebarThreadView[]): ReadonlyMap<string, number> {
  return new Map(groupWorkThreads(chats, VIGNETTE_NOW).flatMap(({ id, threads, entries }) => [
    [`section:${id}`, threads.length] as const,
    ...entries.flatMap((entry) => (
      entry.kind === "group" ? [[`group:${entry.block.key}`, entry.block.members.length] as const] : []
    )),
  ]));
}

export function vignetteWorkItems(
  chats: readonly SidebarThreadView[],
  foldedGroupId: string | null = null,
  countedChats: readonly SidebarThreadView[] = chats,
): VignetteWorkItem[] {
  const items: VignetteWorkItem[] = [];
  const counts = vignetteCounts(countedChats);
  let top = 0;
  for (const section of groupWorkThreads(chats, VIGNETTE_NOW)) {
    if (section.entries.length === 0) continue;
    const setSize = section.threads.length;
    let position = 0;
    const id = `section:${section.id}`;
    items.push({ kind: "section", id, top, section, count: counts.get(id) ?? 0 });
    top += WORK_SECTION_HEIGHT;
    for (const entry of section.entries) {
      const block = entry.kind === "group" ? entry.block : null;
      const members = entry.kind === "group" ? entry.block.members : [entry.thread];
      const expanded = block?.group.id !== foldedGroupId;
      if (block) {
        const id = `group:${block.key}`;
        items.push({ kind: "group", id, top, block, count: counts.get(id) ?? 0, expanded });
        top += WORK_GROUP_HEIGHT;
      }
      for (const chat of members) {
        position += 1;
        if (!expanded) continue;
        const member = block ? { block, last: chat === members.at(-1) } : null;
        const id = `thread:${chat.conversation.id}`;
        items.push({ kind: "chat", id, top, chat, sectionId: section.id, position, setSize, member });
        top += WORK_ROW_HEIGHT;
      }
    }
  }
  return items;
}

export function vignetteChatTop(items: readonly VignetteWorkItem[], chat: SidebarThreadView): number {
  const { id } = chat.conversation;
  return items.find((item) => item.kind === "chat" && item.chat.conversation.id === id)?.top ?? 0;
}

export function VignetteWorkList({
  items,
  context,
  playing,
  liftedId = null,
}: {
  items: readonly VignetteWorkItem[];
  context: ActivityRowContext;
  playing: boolean;
  liftedId?: string | null;
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  useSidebarIndexMotion({
    containerRef: list,
    enabled: playing && !reducedMotion,
    layoutKey: sidebarWorkLayoutKey(false, items),
  });
  return (
    <div ref={list} className="vg-sidebar-list">
      {items.map((item) => {
        if (item.kind === "section") {
          return (
            <WorkSectionHeading
              key={item.id}
              section={item.section}
              count={item.count}
              expanded
              disclosure={false}
              onToggle={nothing}
            />
          );
        }
        if (item.kind === "group") {
          return (
            <WorkGroupHeading
              key={item.id}
              block={item.block}
              listed={item.count}
              total={item.count}
              expanded={item.expanded}
              active={false}
              dropTarget={false}
              urgentStatus={mostUrgentSignal(item.block.members)}
              menuOpen={false}
              menu={null}
              rename={null}
              setMenuTrigger={nothing}
              onToggle={nothing}
              onOpenMenu={nothing}
            />
          );
        }
        const { conversation } = item.chat;
        const row = conversation.id === liftedId
          ? <div className="work-drag-gap" style={{ height: WORK_ROW_HEIGHT - ROW_GAP }} />
          : (
            <ActivityThreadRow
              conversation={conversation}
              position={item.position}
              setSize={item.setSize}
              sectionId={item.sectionId}
              groupBranchesDiffer={item.member?.block.branchesDiffer}
              context={context}
            />
          );
        return item.member
          ? <div key={conversation.id} className={clsx("work-group-member", item.member.last && "is-last")}>{row}</div>
          : <Fragment key={conversation.id}>{row}</Fragment>;
      })}
    </div>
  );
}
