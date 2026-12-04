import type { ServerEvent } from "@shared/contracts";
import type { CommandWithoutId } from "../../lib/runtimeCommands";
import type { SettingsViewProps } from "../settings/settingsTypes";

type SettingsSaveRunner = (key: string, command: CommandWithoutId, options?: { reportError?: boolean }) => Promise<ServerEvent>;

export function settingsSaveActions(run: SettingsSaveRunner): Pick<SettingsViewProps, "onSaveCommand" | "onUpdate" | "onSetDefaultModel" | "onRestoreDefaults"> {
  const onSaveCommand = (command: CommandWithoutId): Promise<ServerEvent> => run(command.type, command, { reportError: false });
  const save = async (command: CommandWithoutId): Promise<void> => {
    await onSaveCommand(command);
  };
  return {
    onSaveCommand,
    onUpdate: (payload) => save({ type: "settings.update", payload }),
    onSetDefaultModel: (payload) => save({ type: "settings.default-model.set", payload }),
    onRestoreDefaults: () => save({ type: "settings.restore-defaults", payload: {} }),
  };
}
