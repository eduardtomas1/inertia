import type { AppSettings, ColorThemeId } from "@shared/contracts";
import { DEFAULT_APP_KEYBINDINGS, type AppShortcutAction } from "@shared/keybindings";
import type { PrivateConnectStateView } from "@shared/private-connect/protocol";
import { INERTIA_VERSION } from "@shared/version";
import { COLOR_THEME_OPTIONS } from "../../utils/colorThemes";
import { backendKeyState, providerAccountState } from "../../utils/backendSettingsModel";
import { newChatModelLabel } from "./sections/NewChatDefaults";
import type { SettingsSectionContext } from "./settingsTypes";

export interface SettingsSummaryContext extends SettingsSectionContext {
  privateConnect: { state: PrivateConnectStateView | null; error: string | null };
}

export type SettingsSummary = (context: SettingsSummaryContext) => string;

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

export const agentsSummary: SettingsSummary = ({ providers, backendProfiles }) => {
  const accounts = providers.filter((provider) => providerAccountState(provider, undefined).tone === "ready").length;
  const keys = backendProfiles.filter((profile) => backendKeyState(profile, false).tone === "ready").length;
  const ready = [
    ...(accounts > 0 ? [counted(accounts, "provider", "providers")] : []),
    ...(keys > 0 ? [counted(keys, "API key", "API keys")] : []),
  ];
  return ready.length === 0 ? "No provider ready" : `${ready.join(" and ")} ready`;
};

export const customAgentsSummary: SettingsSummary = ({ customAgents }) =>
  customAgents?.length ? counted(customAgents.length, "agent", "agents") : "No custom agents";

export const projectsSummary: SettingsSummary = ({ regularProjects }) =>
  regularProjects.length > 0 ? counted(regularProjects.length, "project", "projects") : "No projects";

export const devicesSummary: SettingsSummary = ({ privateConnect: { state, error } }) => {
  if (!state) return error ? "Private Connect unavailable" : "Checking Private Connect…";
  if (!state.available) return "Private Connect unavailable";
  if (!state.enabled || state.status === "off") return "Private Connect off";
  if (state.status === "error") return "Private Connect needs attention";
  if (state.status === "starting") return "Private Connect starting…";
  const now = Date.now();
  const paired = state.devices.filter((device) => device.revokedAt === null && Date.parse(device.expiresAt) > now).length;
  return `Private Connect on · ${paired === 0 ? "No devices" : counted(paired, "device", "devices")}`;
};

export const dataSummary: SettingsSummary = ({ archivedCount }) =>
  archivedCount ? counted(archivedCount, "archived chat", "archived chats") : "No archived chats";

export const helpSummary: SettingsSummary = ({ appUpdateStatus }) => {
  const { state, latestVersion } = appUpdateStatus ?? {};
  if (latestVersion && state === "downloaded") return `Update ${latestVersion} ready to install`;
  if (latestVersion && (state === "available" || state === "downloading")) return `Update ${latestVersion} available`;
  return `Version ${appUpdateStatus?.currentVersion ?? INERTIA_VERSION}`;
};
