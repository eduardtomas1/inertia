import type { AppSettings, Project } from "@shared/contracts";
import { useLoadedSurface } from "../../../hooks/useLoadedSurface";
import { failedNotice } from "../../surfaceFailure";
import {
  loadConnectionsAndDevicesSettings,
  loadDiscordSettings,
  loadSnapshotSettings,
} from "../../settingsSectionLoaders";
import { SettingsSectionFallback } from "../SettingsSectionFallback";
import { DictationSettings } from "../../dictation/DictationSettings";

export const loadDevicesSections = (): Promise<unknown> => Promise.all([
  loadConnectionsAndDevicesSettings(),
  loadSnapshotSettings(),
  loadDiscordSettings(),
]);

export function DevicesSettings({
  projects,
  disabled,
  repositoryUrl,
  onUpdate,
}: {
  projects: Project[];
  disabled: boolean;
  repositoryUrl: string;
  onUpdate: (settings: Partial<AppSettings>) => Promise<void>;
}): React.JSX.Element {
  const PrivateConnect = useLoadedSurface(loadConnectionsAndDevicesSettings, true, failedNotice("Connected devices"));
  const Snapshots = useLoadedSurface(loadSnapshotSettings, true, failedNotice("Snapshots"));
  const Discord = useLoadedSurface(loadDiscordSettings, true, failedNotice("Discord"));
  if (!PrivateConnect || !Snapshots || !Discord) return <SettingsSectionFallback />;
  return (
    <>
      <PrivateConnect projects={projects} />
      <Snapshots />
      <DictationSettings />
      <Discord disabled={disabled} repositoryUrl={repositoryUrl} onUpdate={onUpdate} />
    </>
  );
}
