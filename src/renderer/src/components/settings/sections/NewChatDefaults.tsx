import type {
  AppSettings,
  ModelBackendDefault,
  ModelBackendProfileView,
  ModelSelection,
  ProviderInfo,
} from "@shared/contracts";
import { providerNativeBackendProfile } from "@shared/model-routing";
import { effectiveNewChatDefault } from "@shared/new-chat-default";
import { buildComposerModelRoutes, type ComposerModelRoute } from "../../../utils/modelChooserRoutes";
import { modelRouteIdentityKey } from "../../../utils/modelFavorites";
import { FULL_ACCESS_CAUTION } from "../accessCaution";
import { SettingSelect, type SettingOption } from "../SettingControls";
import { SettingsGroup } from "../SettingsLayout";

type DefaultModelUpdate = Pick<AppSettings, "defaultProvider" | "defaultModel" | "defaultReasoningEffort">;

export interface NewChatDefaultsProps {
  settings: AppSettings;
  disabled: boolean;
  providers: ProviderInfo[];
  backendProfiles: ModelBackendProfileView[];
  backendDefaults: ModelBackendDefault[];
  onUpdate: (settings: Partial<AppSettings>) => Promise<void>;
  onSetDefaultModel: (update: DefaultModelUpdate) => Promise<void>;
  onSetBackendDefault: (projectId: string | null, selection: ModelSelection) => Promise<void>;
}

const WORK_MODES: readonly SettingOption<AppSettings["defaultInteractionMode"]>[] = [
  { value: "build", label: "Build" },
  { value: "plan", label: "Plan" },
];
const ACCESS_MODES: readonly SettingOption<AppSettings["defaultAccessMode"]>[] = [
  { value: "supervised", label: "Supervised" },
  { value: "auto-edit", label: "Auto-accept edits" },
  { value: "full", label: "Full access" },
];
const NEW_CHAT_LOCATIONS: readonly SettingOption<AppSettings["newThreadMode"]>[] = [
  { value: "local", label: "Current checkout" },
  { value: "worktree", label: "New worktree" },
];

function routeLabel(route: Pick<ComposerModelRoute, "modelId" | "displayName" | "providerLabel">): string {
  return route.modelId === "provider-default" ? `${route.providerLabel} default` : route.displayName;
}

type NewChatRouteInput = Pick<NewChatDefaultsProps, "settings" | "providers" | "backendProfiles" | "backendDefaults">;

function newChatRoutes({ settings, providers, backendProfiles, backendDefaults }: NewChatRouteInput): {
  effective: ReturnType<typeof effectiveNewChatDefault>;
  routes: ComposerModelRoute[];
  effectiveKey: string;
  effectiveRoute: ComposerModelRoute | undefined;
} {
  const effective = effectiveNewChatDefault({ providers, backendProfiles, backendDefaults }, settings);
  const routes = buildComposerModelRoutes(providers, backendProfiles, effective.selection, settings.providerIdentityLabels);
  const effectiveKey = modelRouteIdentityKey(effective.selection);
  return { effective, routes, effectiveKey, effectiveRoute: routes.find(({ key }) => key === effectiveKey) };
}

export function newChatModelLabel(input: NewChatRouteInput): string {
  const { effectiveRoute } = newChatRoutes(input);
  return effectiveRoute ? routeLabel(effectiveRoute) : "Default model unavailable";
}

function isNativeRoute(route: Pick<ComposerModelRoute, "providerId" | "backendProfileId">): boolean {
  return route.providerId !== null && route.backendProfileId === providerNativeBackendProfile(route.providerId).id;
}

function reasoningLabels(
  selection: ModelSelection,
  providers: readonly ProviderInfo[],
  profiles: readonly ModelBackendProfileView[],
): { labels: Map<string, string>; modelDefault: string | null } {
  const profile = profiles.find(({ id }) => id === selection.backendProfileId);
  const profileModel = profile?.models.find(({ id }) => id === selection.modelId);
  if (profileModel) {
    return { labels: new Map(profileModel.reasoningOptions.map(({ value, label }) => [value, label])), modelDefault: null };
  }
  const provider = providers.find(({ id }) => selection.backendProfileId === providerNativeBackendProfile(id).id);
  const model = selection.modelId === "provider-default"
    ? provider?.models.find(({ isDefault }) => isDefault) ?? provider?.models[0]
    : provider?.models.find(({ id }) => id === selection.modelId);
  return {
    labels: new Map(model?.reasoningOptions.map(({ value, label }) => [value, label]) ?? []),
    modelDefault: model?.defaultReasoningEffort || null,
  };
}

export function NewChatDefaults({
  settings,
  disabled,
  providers,
  backendProfiles,
  backendDefaults,
  onUpdate,
  onSetDefaultModel,
  onSetBackendDefault,
}: NewChatDefaultsProps): React.JSX.Element {
  const { effective, routes, effectiveKey, effectiveRoute } = newChatRoutes({ settings, providers, backendProfiles, backendDefaults });
  const modelOptions: SettingOption<string>[] = [
    ...(effectiveRoute ? [] : [{ value: effectiveKey, label: `${effective.selection.alias ?? effective.selection.modelId} (unavailable)`, disabled: true }]),
    ...routes.map((route) => ({
      value: route.key,
      label: `${routeLabel(route)}${route.selectable ? "" : " (unavailable)"}`,
      disabled: !route.selectable,
      group: `${route.backendProfileName} · ${route.harnessLabel}`,
    })),
  ];
  const { labels, modelDefault } = reasoningLabels(effective.selection, providers, backendProfiles);
  const levels = effectiveRoute?.reasoningOptions ?? [];
  const reasoningOptions: SettingOption<string>[] = [
    { value: "", label: modelDefault ? `Model default (${labels.get(modelDefault) ?? modelDefault})` : "Model default" },
    ...levels.map((value) => ({ value, label: labels.get(value) ?? value })),
  ];
  const storedProvider = providers.find(({ id }) => id === settings.defaultProvider);
  const fallbackProvider = providers.find(({ id }) => id === effective.providerId);
  const nativeDefault = (providerId: DefaultModelUpdate["defaultProvider"], modelId: string, reasoning: string): Promise<void> =>
    onSetDefaultModel({
      defaultProvider: providerId,
      defaultModel: modelId === "provider-default" ? "" : modelId,
      defaultReasoningEffort: reasoning,
    });
  const chooseModel = async (key: string): Promise<void> => {
    const route = routes.find((candidate) => candidate.key === key);
    if (!route?.selectable) return;
    if (isNativeRoute(route) && route.providerId) await nativeDefault(route.providerId, route.modelId, "");
    else await onSetBackendDefault(null, route.selection);
  };
  const fallback = effective.source === "fallback";
  const chooseReasoning = async (reasoning: string): Promise<void> => {
    if (fallback) return;
    if (effective.source === "global-backend") {
      await onSetBackendDefault(null, { ...effective.selection, reasoningEffort: reasoning || null });
      return;
    }
    if (effective.providerId) await nativeDefault(effective.providerId, effective.modelId, reasoning);
  };
  return (
    <SettingsGroup title="New chats" headingId="new-chats-heading" settingId="new-chat-defaults">
      <div className="settings-rows">
        <SettingSelect
          id="new-chat-model"
          title="Model"
          description={fallback && storedProvider && fallbackProvider
            ? `${storedProvider.label} is not available, so new chats use ${fallbackProvider.label}.`
            : undefined}
          value={effectiveKey}
          options={modelOptions}
          disabled={disabled}
          onChange={chooseModel}
        />
        <SettingSelect
          id="new-chat-reasoning"
          title="Reasoning"
          description={fallback ? "Choose a model to change its reasoning." : undefined}
          value={levels.length > 0 ? effective.reasoning ?? "" : ""}
          options={levels.length > 0 ? reasoningOptions : reasoningOptions.slice(0, 1)}
          disabled={disabled}
          inactive={levels.length === 0 || fallback}
          onChange={chooseReasoning}
        />
        <SettingSelect
          id="new-chat-work-mode"
          title="Work mode"
          value={settings.defaultInteractionMode}
          options={WORK_MODES}
          disabled={disabled}
          onChange={(defaultInteractionMode) => onUpdate({ defaultInteractionMode })}
        />
        <SettingSelect
          id="new-chat-access"
          title="Access"
          description={FULL_ACCESS_CAUTION}
          value={settings.defaultAccessMode}
          options={ACCESS_MODES}
          disabled={disabled}
          onChange={(defaultAccessMode) => onUpdate({ defaultAccessMode })}
        />
        <SettingSelect
          id="new-chat-location"
          title="Where new chats run"
          value={settings.newThreadMode}
          options={NEW_CHAT_LOCATIONS}
          disabled={disabled}
          onChange={(newThreadMode) => onUpdate({ newThreadMode })}
        />
      </div>
    </SettingsGroup>
  );
}
