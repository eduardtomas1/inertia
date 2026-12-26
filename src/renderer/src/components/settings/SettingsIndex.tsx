import type { KeyboardEvent, RefObject } from "react";
import { ChevronRight } from "lucide-react";

import { usePrivateConnectState } from "../../hooks/usePrivateConnectState";
import type { SettingsSection } from "../../lib/settingsTarget";
import type { SettingsRowMetadata, SettingsSectionRows } from "../settingsRows";
import { prefetchSettingsSection, SETTINGS_SECTION_GROUPS } from "../settingsSections";
import { useSectionMemory } from "./sectionMemory";
import { EMPTY_SETTINGS_SEARCH, SettingsSearch, type SettingsSearchState } from "./SettingsSearch";
import type { SettingsSummaryContext } from "./settingsSummaries";
import type { SettingsSectionContext } from "./settingsTypes";

const ROW = "button[data-settings-section]";

function moveRowFocus(event: KeyboardEvent<HTMLElement>, search: HTMLInputElement | null): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW)];
  const index = rows.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const next = event.key === "ArrowDown" ? rows[index + 1]
    : event.key === "ArrowUp" ? rows[index - 1] ?? search
      : event.key === "Home" ? rows[0]
        : event.key === "End" ? rows.at(-1)
          : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
}

export function SettingsIndex({
  context,
  searchSections,
  searchRef,
  listRef,
  onOpenSection,
  onOpenRow,
}: {
  context: SettingsSectionContext;
  searchSections: readonly SettingsSectionRows[];
  searchRef: RefObject<HTMLInputElement | null>;
  listRef: RefObject<HTMLElement | null>;
  onOpenSection: (section: SettingsSection) => void;
  onOpenRow: (row: SettingsRowMetadata) => void;
}): React.JSX.Element {
  const [search, setSearch] = useSectionMemory<SettingsSearchState>(context.memory, "search", () => EMPTY_SETTINGS_SEARCH);
  const privateConnect = usePrivateConnectState();
  const summaryContext: SettingsSummaryContext = { ...context, privateConnect };
  return (
    <div className="settings-index">
      <SettingsSearch
        search={search}
        sections={searchSections}
        inputRef={searchRef}
        onSearchChange={setSearch}
        onChoose={onOpenRow}
        onLeaveDown={() => listRef.current?.querySelector<HTMLElement>(ROW)?.focus()}
      />
      {search.query.trim() === "" && (
        <nav ref={listRef} aria-label="Settings sections" onKeyDown={(event) => moveRowFocus(event, searchRef.current)}>
          {SETTINGS_SECTION_GROUPS.map((group) => (
            <ul className="settings-index-group" key={group[0]!.group}>
              {group.map((definition) => {
                const Icon = definition.icon;
                const summary = definition.summary(summaryContext);
                const prefetch = (): void => prefetchSettingsSection(definition);
                return (
                  <li key={definition.id}>
                    <button
                      type="button"
                      className="settings-index-row"
                      data-settings-section={definition.id}
                      aria-label={`${definition.label}, ${summary}`}
                      onFocus={prefetch}
                      onPointerEnter={prefetch}
                      onClick={() => onOpenSection(definition.id)}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span className="settings-index-label">{definition.label}</span>
                      <span className="settings-index-summary">{summary}</span>
                      <ChevronRight size={14} aria-hidden="true" className="settings-index-chevron" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ))}
        </nav>
      )}
    </div>
  );
}
