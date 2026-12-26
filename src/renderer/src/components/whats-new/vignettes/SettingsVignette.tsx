import { Bell, FolderOpen, Keyboard, MessagesSquare, Palette, Plug, Users, type LucideIcon } from "lucide-react";

import { SETTINGS_SECTION_ROWS } from "../../settingsRows";
import { SettingsIndexRow } from "../../settings/SettingsIndexRow";
import { SettingsSearch } from "../../settings/SettingsSearch";
import { VignetteStage } from "../vignette/VignetteKit";
import { useVignetteScene, type VignetteTimeline } from "../vignette/timeline";
import type { VignetteProps } from "./vignetteProps";
import "../../settings/settings.css";

const QUERY = "sound";

type SettingsScene = "list" | `type-${number}` | "results" | "clear";

export const SETTINGS_INDEX_GROUPS: readonly (readonly (readonly [icon: LucideIcon, label: string, summary: string])[])[] = [
  [
    [Palette, "Appearance", "System · Inertia"],
    [MessagesSquare, "Chats", "Local model"],
    [Bell, "Notifications", "Alerts on · Sound on"],
    [Keyboard, "Keyboard", "Default shortcuts"],
  ],
  [
    [Plug, "Agents", "2 providers ready"],
    [Users, "Custom agents", "No custom agents"],
  ],
  [
    [FolderOpen, "Projects", "3 projects"],
  ],
];

export const SETTINGS_TIMELINE: VignetteTimeline<SettingsScene> = {
  scenes: [
    ["list", 2_200],
    ...Array.from(QUERY, (_letter, index): [SettingsScene, number] => [`type-${index + 1}`, 150]),
    ["results", 2_400],
    ["clear", 500],
  ],
  still: "list",
};

const nothing = (): void => undefined;

function typed(scene: SettingsScene): string {
  if (scene === "results") return QUERY;
  return scene.startsWith("type-") ? QUERY.slice(0, Number(scene.slice(5))) : "";
}

export function SettingsVignette({ playing }: VignetteProps): React.JSX.Element {
  const scene = useVignetteScene(SETTINGS_TIMELINE, playing);
  const query = typed(scene);
  return (
    <VignetteStage name="settings" scene={scene}>
      <div className="settings-index">
        <SettingsSearch
          search={{ query, activeId: null }}
          sections={SETTINGS_SECTION_ROWS}
          onSearchChange={nothing}
          onChoose={nothing}
          onLeaveDown={nothing}
        />
        {query === "" && (
          <nav>
            {SETTINGS_INDEX_GROUPS.map((group) => (
              <ul className="settings-index-group" key={group[0]![1]}>
                {group.map(([icon, label, summary]) => (
                  <li key={label}><SettingsIndexRow icon={icon} label={label} summary={summary} /></li>
                ))}
              </ul>
            ))}
          </nav>
        )}
      </div>
    </VignetteStage>
  );
}
