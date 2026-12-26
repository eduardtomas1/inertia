import type { AppSettings, ColorThemeId } from "@shared/contracts";
import { DEFAULT_APP_KEYBINDINGS, type AppShortcutAction } from "@shared/keybindings";
import { COLOR_THEME_OPTIONS } from "../../utils/colorThemes";
import { providerAccountState } from "../../utils/backendSettingsModel";
import { newChatModelLabel } from "./sections/NewChatDefaults";
import type { SettingsSectionContext } from "./settingsTypes";

export type SettingsSummary = (context: SettingsSectionContext) => string | null;

const APPEARANCE_MODES: Record<AppSettings["theme"], string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

function counted(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function colourThemeName(theme: ColorThemeId, customColour: string | null | undefined): string {
  if (customColour) return "Custom colour";
  return COLOR_THEME_OPTIONS.find(({ id }) => id === theme)?.label ?? theme;
}

export const appearanceSummary: SettingsSummary = ({ settings }) => {
  const light = colourThemeName(settings.lightColorTheme ?? settings.colorTheme, settings.lightCustomColor);
  const dark = colourThemeName(settings.darkColorTheme ?? settings.colorTheme, settings.darkCustomColor);
  const colours = settings.theme === "light" ? light
    : settings.theme === "dark" ? dark
      : light === dark ? light : `${light} / ${dark}`;
  return `${APPEARANCE_MODES[settings.theme]} · ${colours}`;
};

export const chatsSummary: SettingsSummary = ({ settings, providers, backendProfiles, backendDefaults }) =>
  newChatModelLabel({ settings, providers, backendProfiles, backendDefaults });

export const notificationsSummary: SettingsSummary = ({ settings }) => {
  const sound = settings.completionSound.enabled;
  if (!settings.desktopNotifications) return sound ? "Sound only" : "Off";
  const alerts = settings.notifyOnlyInBackground ? "Alerts in background" : "Alerts on";
  return sound ? `${alerts} · Sound on` : alerts;
};

export const keyboardSummary: SettingsSummary = ({ settings }) => {
  const changed = (Object.keys(DEFAULT_APP_KEYBINDINGS) as AppShortcutAction[])
    .filter((action) => settings.keybindings[action] !== DEFAULT_APP_KEYBINDINGS[action]).length;
  return changed === 0 ? "Default shortcuts" : `${changed} changed`;
};

export const agentsSummary: SettingsSummary = ({ providers }) => {
  if (providers.length === 0) return null;
  const ready = providers.filter((provider) => providerAccountState(provider, undefined).tone === "ready").length;
  return ready === 0 ? "No provider ready" : `${counted(ready, "provider", "providers")} ready`;
};

export const customAgentsSummary: SettingsSummary = ({ customAgents }) =>
  customAgents?.length ? counted(customAgents.length, "agent", "agents") : null;

export const projectsSummary: SettingsSummary = ({ regularProjects }) =>
  regularProjects.length > 0 ? counted(regularProjects.length, "project", "projects") : null;

export const dataSummary: SettingsSummary = ({ archivedCount }) =>
  archivedCount ? counted(archivedCount, "archived chat", "archived chats") : null;

export const helpSummary: SettingsSummary = ({ appUpdateStatus }) => {
  if (!appUpdateStatus) return null;
  const { state, latestVersion, currentVersion } = appUpdateStatus;
  if (latestVersion && state === "downloaded") return `Update ${latestVersion} ready to install`;
  if (latestVersion && (state === "available" || state === "downloading")) return `Update ${latestVersion} available`;
  return `Version ${currentVersion}`;
};
