import { useEffect, useId, useMemo, useRef, type Ref } from "react";
import clsx from "clsx";
import { Search } from "lucide-react";

import type { SettingsRowMetadata, SettingsSectionRows } from "../settingsRows";
import { searchSettings, type SettingsMatchRange } from "./settingsMatcher";
import "./SettingsSearch.css";

export interface SettingsSearchState {
  query: string;
  activeId: string | null;
}

export const EMPTY_SETTINGS_SEARCH: SettingsSearchState = { query: "", activeId: null };

function MarkedTitle({ title, ranges }: { title: string; ranges: readonly SettingsMatchRange[] }): React.JSX.Element {
  const parts: React.ReactNode[] = [];
  let offset = 0;
  for (const [start, end] of ranges) {
    parts.push(title.slice(offset, start), <mark key={start}>{title.slice(start, end)}</mark>);
    offset = end;
  }
  return <>{parts}{title.slice(offset)}</>;
}

export function SettingsSearch({
  search,
  sections,
  inputRef,
  onSearchChange,
  onChoose,
  onLeaveDown,
}: {
  search: SettingsSearchState;
  sections: readonly SettingsSectionRows[];
  inputRef?: Ref<HTMLInputElement>;
  onSearchChange: (search: SettingsSearchState) => void;
  onChoose: (row: SettingsRowMetadata) => void;
  onLeaveDown: () => void;
}): React.JSX.Element {
  const { query, activeId } = search;
  const resultsId = useId();
  const optionId = (row: SettingsRowMetadata): string => `${resultsId}-${row.id}`;
  const activeRef = useRef<HTMLButtonElement>(null);
  const setActiveId = (id: string): void => {
    if (id !== activeId) onSearchChange({ query, activeId: id });
  };
  const groups = useMemo(() => searchSettings(query, sections), [query, sections]);
  const rows = useMemo(() => groups.flatMap(({ results }) => results.map(({ row }) => row)), [groups]);
  const searching = query.trim() !== "";
  const listed = searching && rows.length > 0;
  const activeIndex = Math.max(0, rows.findIndex(({ id }) => id === activeId));
  const active = searching ? rows[activeIndex] : undefined;
  useEffect(() => {
    if (active) activeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  const changeQuery = (next: string): void => onSearchChange({ query: next, activeId: null });
  const choose = (row: SettingsRowMetadata | undefined): void => {
    if (!row) return;
    setActiveId(row.id);
    onChoose(row);
  };
  const move = (step: number): void => {
    if (rows.length === 0) return;
    setActiveId(rows[(activeIndex + step + rows.length) % rows.length]!.id);
  };
  return (
    <>
      <div className="settings-search">
        <Search size={14} aria-hidden="true" />
        <input
          ref={inputRef}
          className="settings-search-input"
          data-escape-leaves=""
          value={query}
          placeholder="Search settings"
          aria-label="Search settings"
          aria-keyshortcuts="/"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listed}
          aria-controls={listed ? resultsId : undefined}
          aria-activedescendant={active ? optionId(active) : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={80}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && query) {
              event.preventDefault();
              changeQuery("");
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              if (searching) move(1);
              else onLeaveDown();
            } else if (event.key === "ArrowUp" && searching) {
              event.preventDefault();
              move(-1);
            } else if (event.key === "Enter" && searching) {
              event.preventDefault();
              choose(active);
            }
          }}
        />
        {!query && <kbd className="kbd-chip" aria-hidden="true">/</kbd>}
      </div>
      {listed && (
        <div className="settings-search-results">
          <div id={resultsId} role="listbox" aria-label="Matching settings">
            {groups.map(({ sectionId, label, results }) => (
              <div className="settings-search-group" role="group" aria-label={label} key={sectionId}>
                <span>{label}</span>
                {results.map(({ row, ranges }) => {
                  const ambiguous = results.some((other) => other.row !== row && other.row.title === row.title);
                  return (
                    <button
                      ref={row === active ? activeRef : undefined}
                      type="button"
                      tabIndex={-1}
                      id={optionId(row)}
                      role="option"
                      aria-selected={row === active}
                      className={clsx(row === active && "is-active")}
                      key={row.id}
                      onPointerMove={() => setActiveId(row.id)}
                      onClick={() => choose(row)}
                    >
                      <span><MarkedTitle title={row.title} ranges={ranges} /></span>
                      {ambiguous && <small>{row.group}</small>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
      <p className={rows.length > 0 || !searching ? "visually-hidden" : "settings-search-empty"} role="status" aria-live="polite">
        {!searching ? "" : rows.length === 0 ? "No settings match" : `${rows.length} ${rows.length === 1 ? "setting" : "settings"}`}
      </p>
    </>
  );
}
