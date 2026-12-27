import { useEffect, useState } from "react";

import {
  COLLAPSIBLE_WORK_SECTIONS,
  INITIAL_WORK_PAGES,
  paginatedSection,
  WORK_PAGE_SIZE,
  type PaginatedWorkSectionId,
  type WorkPages,
} from "../../hooks/useSidebarWorkIndex";
import type { SidebarWorkSectionId } from "../../utils/sidebarModel";
import type { SidebarWorkSection } from "../../utils/sidebarSections";
import { toggleSidebarGroup, useSidebarGroupToggles } from "./sidebarGroupToggles";

const WORK_SECTIONS_STORAGE_KEY = "inertia:sidebar:work-sections:v1";
const NO_FOLDS: ReadonlySet<string> = new Set();

interface SearchView {
  search: string;
  pages: WorkPages;
  foldedGroups: ReadonlySet<string>;
}

export interface SidebarFolds {
  pages: WorkPages;
  expandedSections: ReadonlySet<SidebarWorkSectionId>;
  groupToggles: ReadonlySet<string>;
  foldedInSearch: ReadonlySet<string>;
  showMore: (sectionId: PaginatedWorkSectionId) => void;
  toggleSection: (sectionId: SidebarWorkSectionId) => void;
  toggleGroup: (key: string) => void;
  revealGroupOf: (conversationId: string, sections: readonly SidebarWorkSection[]) => boolean;
}

function storedExpandedSections(): Set<SidebarWorkSectionId> {
  try {
    const stored = (window.localStorage.getItem(WORK_SECTIONS_STORAGE_KEY) ?? "").split(",");
    return new Set([...COLLAPSIBLE_WORK_SECTIONS].filter((section) => stored.includes(section)));
  } catch {
    return new Set();
  }
}

function toggled<T>(current: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(current);
  if (!next.delete(value)) next.add(value);
  return next;
}

function freshView(search: string): SearchView {
  return { search, pages: INITIAL_WORK_PAGES, foldedGroups: NO_FOLDS };
}

export function useSidebarFolds(query: string, scopeKey: string): SidebarFolds {
  const search = query.trim() ? `${scopeKey}\0${query}` : "";
  const [expandedSections, setExpandedSections] = useState<ReadonlySet<SidebarWorkSectionId>>(storedExpandedSections);
  const [stored, setView] = useState(() => freshView(search));
  const view = stored.search === search ? stored : freshView(search);
  if (view !== stored) setView(view);
  const { pages, foldedGroups } = view;
  const groupToggles = useSidebarGroupToggles();

  useEffect(() => {
    try {
      window.localStorage.setItem(WORK_SECTIONS_STORAGE_KEY, [...expandedSections].join(","));
    } catch {
      return;
    }
  }, [expandedSections]);

  const setPage = (sectionId: PaginatedWorkSectionId, size: (current: number) => number): void => {
    setView((current) => {
      const next = size(current.pages[sectionId]);
      return next === current.pages[sectionId] ? current : { ...current, pages: { ...current.pages, [sectionId]: next } };
    });
  };

  return {
    pages,
    expandedSections,
    groupToggles,
    foldedInSearch: foldedGroups,
    showMore: (sectionId) => setPage(sectionId, (current) => current + WORK_PAGE_SIZE),
    toggleSection: (sectionId) => setExpandedSections((current) => toggled(current, sectionId)),
    toggleGroup: (key) => {
      if (!search) {
        toggleSidebarGroup(key);
        return;
      }
      setView((current) => ({ ...current, foldedGroups: toggled(current.foldedGroups, key) }));
    },
    revealGroupOf: (conversationId, sections) => {
      for (const { id, entries } of sections) {
        const index = entries.findIndex((entry) => (
          entry.kind === "group" && entry.block.members.some(({ conversation }) => conversation.id === conversationId)
        ));
        if (index < 0) continue;
        if (COLLAPSIBLE_WORK_SECTIONS.has(id)) {
          setExpandedSections((current) => (current.has(id) ? current : new Set(current).add(id)));
        }
        const pageId = paginatedSection(id);
        if (pageId) setPage(pageId, (current) => Math.max(current, Math.ceil((index + 1) / WORK_PAGE_SIZE) * WORK_PAGE_SIZE));
        return true;
      }
      return false;
    },
  };
}
