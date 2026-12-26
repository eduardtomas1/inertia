import { memo, type ComponentType } from "react";
import {
  Bell,
  CircleHelp,
  Database,
  FolderOpen,
  Keyboard,
  MessagesSquare,
  MonitorSmartphone,
  Palette,
  Plug,
  Users,
  type LucideIcon,
} from "lucide-react";

import { RESTORE_DEFAULTS_RESETS } from "@shared/restore-defaults";
import type { SettingsSection } from "../lib/settingsTarget";
import { createSurfaceLoader, type SurfaceLoader } from "../utils/surfaceLoader";
import type { SurfaceHelpId } from "../utils/surfaceHelp";
import { AgentsSettings } from "./settings/sections/AgentsSettings";
import { AppearanceSettings } from "./settings/sections/AppearanceSettings";
import { ChatsSettings } from "./settings/sections/ChatsSettings";
import { DataSettings } from "./settings/sections/DataSettings";
import { DevicesSettings, loadDevicesSections } from "./settings/sections/DevicesSettings";
import { HelpSettings, loadHelpSections } from "./settings/sections/HelpSettings";
import { KeyboardSettings } from "./settings/sections/KeyboardSettings";
import { NotificationsSettings } from "./settings/sections/NotificationsSettings";
import { chosenProjectId } from "./settings/sectionMemory";
import {
  agentsSummary,
  appearanceSummary,
  chatsSummary,
  customAgentsSummary,
  dataSummary,
  devicesSummary,
  helpSummary,
  keyboardSummary,
  notificationsSummary,
  projectsSummary,
  type SettingsSummary,
} from "./settings/settingsSummaries";
import type { SettingsSectionContext } from "./settings/settingsTypes";
import {
  loadAttachmentStorageSettings,
  loadLifecycleIntegritySettings,
  loadMascotSettings,
  loadModelBackendsSettings,
} from "./settingsSectionLoaders";
import { settingsSectionRows, type SettingsRowMetadata } from "./settingsRows";

type SectionLoader<Props> = SurfaceLoader<{ default: ComponentType<Props> }>;

const EMPTY_AGENTS: NonNullable<SettingsSectionContext["customAgents"]> = [];
const EMPTY_SKILLS: NonNullable<SettingsSectionContext["skills"]> = [];

type RestoreDefaultsGroup = (typeof RESTORE_DEFAULTS_RESETS)[number];

export type SettingsResetKey =
  | RestoreDefaultsGroup["keys"][number]
  | "lightColorTheme"
  | "darkColorTheme"
  | "lightCustomColor"
  | "darkCustomColor";

export interface SettingsSectionReset {
  label: string;
  keys: readonly SettingsResetKey[];
}

function restoreDefaultsKeys(label: RestoreDefaultsGroup["label"]): RestoreDefaultsGroup["keys"] {
  const group = RESTORE_DEFAULTS_RESETS.find((candidate) => candidate.label === label);
  if (!group) throw new Error(`Unknown restore-defaults group: ${label}`);
  return group.keys;
}

const APPEARANCE_RESET_KEYS: readonly SettingsResetKey[] = [
  ...restoreDefaultsKeys("appearance"),
  "lightColorTheme",
  "darkColorTheme",
  "lightCustomColor",
  "darkCustomColor",
];

export type SettingsSectionGroup = "workspace" | "agents" | "code" | "connections" | "system";

export interface SettingsSectionDefinition {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  group: SettingsSectionGroup;
  summary: SettingsSummary;
  contentClassName?: string;
  reset?: SettingsSectionReset;
  /** The surface whose help button sits beside the section title. */
  help?: SurfaceHelpId;
  load: SectionLoader<object>;
  rows: readonly SettingsRowMetadata[];
  select: (context: SettingsSectionContext) => object;
  instanceKey?: (context: SettingsSectionContext) => string;
}

function defineSection<Props extends object>(definition: Omit<SettingsSectionDefinition, "load" | "select"> & {
  load: SectionLoader<Props>;
  select: (context: SettingsSectionContext) => Props;
}): SettingsSectionDefinition {
  return definition as unknown as SettingsSectionDefinition;
}

function staticSection<Props extends object>(component: ComponentType<Props>): SectionLoader<Props> {
  const loaded = { default: memo(component) as ComponentType<Props> };
  const loader = (() => Promise.resolve(loaded)) as SectionLoader<Props>;
  loader.peek = () => loaded;
  return loader;
}

function sectionAfter<Props extends object>(component: ComponentType<Props>, ready: () => Promise<unknown>): SectionLoader<Props> {
  const loaded = { default: memo(component) as ComponentType<Props> };
  return createSurfaceLoader(async () => {
    await ready();
    return loaded;
  });
}

function lazySection<Props extends object>(load: () => Promise<ComponentType<Props>>): SectionLoader<Props> {
  return createSurfaceLoader(async () => ({ default: memo(await load()) as ComponentType<Props> }));
}

export const SETTINGS_SECTIONS: readonly SettingsSectionDefinition[] = [
  defineSection({
    ...settingsSectionRows("appearance"),
    icon: Palette,
    group: "workspace",
    summary: appearanceSummary,
    reset: { label: "Restore appearance defaults", keys: APPEARANCE_RESET_KEYS },
    load: staticSection(AppearanceSettings),
    select: (context) => ({
      settings: context.settings,
      disabled: context.disabled,
      onUpdate: context.onUpdate,
    }),
  }),
  defineSection({
    ...settingsSectionRows("chats"),
    icon: MessagesSquare,
    group: "workspace",
    summary: chatsSummary,
    load: staticSection(ChatsSettings),
    select: (context) => ({
      settings: context.settings,
      disabled: context.disabled,
      providers: context.providers,
      backendProfiles: context.backendProfiles,
      backendDefaults: context.backendDefaults,
      onUpdate: context.onUpdate,
      onSetDefaultModel: context.onSetDefaultModel,
      onSetBackendDefault: context.onSetBackendDefault,
    }),
  }),
  defineSection({
    ...settingsSectionRows("notifications"),
    icon: Bell,
    group: "workspace",
    summary: notificationsSummary,
    load: sectionAfter(NotificationsSettings, loadMascotSettings),
    select: (context) => ({
      settings: context.settings,
      disabled: context.disabled,
      onUpdate: context.onUpdate,
    }),
  }),
  defineSection({
    ...settingsSectionRows("keyboard"),
    icon: Keyboard,
    group: "workspace",
    summary: keyboardSummary,
    load: staticSection(KeyboardSettings),
    select: (context) => ({
      keybindings: context.settings.keybindings,
      disabled: context.disabled,
      onUpdate: context.onUpdate,
    }),
  }),
  defineSection({
    ...settingsSectionRows("agents"),
    icon: Plug,
    group: "agents",
    summary: agentsSummary,
    load: sectionAfter(AgentsSettings, () => Promise.all([loadModelBackendsSettings(), loadLifecycleIntegritySettings()])),
    select: (context) => ({
      settings: context.settings,
      disabled: context.disabled,
      providers: context.providers,
      maintenanceOperations: context.maintenanceOperations,
      maintenanceStatuses: context.maintenanceStatuses,
      onUpdate: context.onUpdate,
      onConnectProvider: context.onConnectProvider,
      onRefreshProvider: context.onRefreshProvider,
      onRefreshProviderMaintenance: context.onRefreshProviderMaintenance,
      onUpdateProvider: context.onUpdateProvider,
      onCancelProviderUpdate: context.onCancelProviderUpdate,
      onOpenProviderUpdateInstructions: context.onOpenProviderUpdateInstructions,
      onChooseCodexBinary: context.onChooseCodexBinary,
      memory: context.memory,
      backendProfiles: context.backendProfiles,
      initialProfileId: context.target?.section === "agents" ? context.target.profileId : undefined,
      initialProfilePanel: context.target?.section === "agents" ? context.target.profilePanel : undefined,
      onLoadBackendProfile: context.onLoadBackendProfile,
      onCreateBackendProfile: context.onCreateBackendProfile,
      onUpdateBackendProfile: context.onUpdateBackendProfile,
      onSetBackendCredential: context.onSetBackendCredential,
      onClearBackendCredential: context.onClearBackendCredential,
      onProbeBackendProfile: context.onProbeBackendProfile,
      onDiscoverBackendModels: context.onDiscoverBackendModels,
      onDeleteBackendProfile: context.onDeleteBackendProfile,
    }),
    instanceKey: (context) => context.target?.section === "agents"
      ? `${context.target.profileId ?? "all"}:${context.target.profilePanel ?? ""}`
      : "all",
  }),
  defineSection({
    ...settingsSectionRows("custom-agents"),
    icon: Users,
    group: "agents",
    summary: customAgentsSummary,
    load: lazySection(async () => (await import("./custom-agents/CustomAgentsSettings")).CustomAgentsSettings),
    select: (context) => ({
      agents: context.customAgents ?? EMPTY_AGENTS,
      skills: context.skills ?? EMPTY_SKILLS,
      confirmDestructiveActions: context.settings.confirmDestructiveActions,
      disabled: context.disabled,
      request: context.onSaveCommand ?? context.onReportCommand,
    }),
  }),
  defineSection({
    ...settingsSectionRows("projects"),
    icon: FolderOpen,
    group: "code",
    summary: projectsSummary,
    help: "projects",
    load: lazySection(async () => (await import("./ProjectSettings")).ProjectSettings),
    select: (context) => ({
      initialProjectId: chosenProjectId(context.memory, context.target) ?? undefined,
      target: context.target,
      memory: context.memory,
      projects: context.regularProjects,
      conversations: context.conversations,
      providers: context.providers,
      settings: context.settings,
      backendDefaults: context.backendDefaults,
      backendProfiles: context.backendProfiles,
      disabled: context.disabled,
      request: context.onSaveCommand ?? context.onReportCommand,
      onOpenConversation: context.onOpenConversation,
      onUpdateSettings: context.onUpdate,
    }),
    instanceKey: (context) => context.target?.section === "projects" ? context.target.projectId ?? "all" : "all",
  }),
  defineSection({
    ...settingsSectionRows("devices"),
    icon: MonitorSmartphone,
    group: "connections",
    summary: devicesSummary,
    load: sectionAfter(DevicesSettings, loadDevicesSections),
    select: (context) => ({
      projects: context.regularProjects,
      disabled: context.disabled,
      repositoryUrl: context.settings.discordReleaseRepositoryUrl,
      onUpdate: context.onUpdate,
    }),
  }),
  defineSection({
    ...settingsSectionRows("data"),
    icon: Database,
    group: "system",
    summary: dataSummary,
    load: sectionAfter(DataSettings, loadAttachmentStorageSettings),
    select: (context) => ({
      settings: context.settings,
      disabled: context.disabled,
      providers: context.providers,
      archivedCount: context.archivedCount ?? 0,
      onLoadArchived: context.onLoadArchived,
      databaseBackup: context.databaseBackup,
      hasActiveTurns: (context.lifecycleDiagnostics?.ownedResources.turns ?? 0) > 0
        || context.conversations.some((conversation) => conversation.status === "running"),
      onReportCommand: context.onSaveCommand ?? context.onReportCommand,
      onUpdate: context.onUpdate,
      onUnarchive: context.onUnarchive,
      onOpenConversation: context.onOpenConversation,
      onRestoreDefaults: context.onRestoreDefaults,
    }),
  }),
  defineSection({
    ...settingsSectionRows("help"),
    icon: CircleHelp,
    group: "system",
    summary: helpSummary,
    contentClassName: "is-diagnostics",
    load: sectionAfter(HelpSettings, loadHelpSections),
    select: (context) => ({
      disabled: context.disabled,
      providers: context.providers,
      projects: context.projects,
      conversations: context.conversations,
      selection: context.target?.section === "help" ? context.target.selection : undefined,
      lifecycleDiagnostics: context.lifecycleDiagnostics,
      onReportCommand: context.onReportCommand,
      onRevealRuntimeLogs: context.onRevealRuntimeLogs,
      onCopyRuntimeDiagnosticReport: context.onCopyRuntimeDiagnosticReport,
      appUpdateStatus: context.appUpdateStatus,
      checkingAppUpdate: context.checkingAppUpdate,
      onCheckAppUpdate: context.onCheckAppUpdate,
      onDownloadAppUpdate: context.onDownloadAppUpdate,
      onCancelAppUpdateDownload: context.onCancelAppUpdateDownload,
      onInstallAppUpdate: context.onInstallAppUpdate,
      onOpenAppRelease: context.onOpenAppRelease,
    }),
  }),
];

export function settingsSectionDefinition(section: SettingsSection): SettingsSectionDefinition {
  return SETTINGS_SECTIONS.find(({ id }) => id === section) ?? SETTINGS_SECTIONS[0]!;
}

export function prefetchSettingsSection(definition: SettingsSectionDefinition): void {
  void definition.load();
}

export const SETTINGS_SECTION_GROUPS: readonly (readonly SettingsSectionDefinition[])[] = SETTINGS_SECTIONS
  .reduce<SettingsSectionDefinition[][]>((groups, definition) => {
    const current = groups.at(-1);
    if (current?.[0]?.group === definition.group) current.push(definition);
    else groups.push([definition]);
    return groups;
  }, []);
