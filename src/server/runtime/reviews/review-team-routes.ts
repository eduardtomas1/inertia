import { clipCodeUnits } from "../../../shared/code-units";
import type { Conversation, ModelSelection, ProviderInfo } from "../../../shared/contracts";
import { providerIdForHarness, providerNativeBackendProfile } from "../../../shared/model-routing";
import { reviewRouteProblem, reviewerRouteLabel } from "../../../shared/review-team-routes";
import type { ReviewTeam, ReviewTeamMember } from "../../../shared/review-teams";
import type { ProviderManager, ProviderRunInput } from "../../providers";
import { publicRuntimeError, RuntimeRequestError, USER_CORRECTABLE_REQUEST } from "../../runtime-errors";
import { resolveRouteSelection } from "../agent-model-routes";
import { abortable } from "../backends/backend-compatibility-probe/core";
import type { BackendProfileController } from "../backends/backend-profile-controller";
import { claudeSpendLimitApplies } from "../turns/turn-request-preparation";

export interface ReviewRouteDependencies {
  backendProfileController: Pick<BackendProfileController, "detail" | "validateSelection" | "readiness">;
  providers: Pick<ProviderManager, "resolveModelRoute" | "admissionProblem">;
  providerInfo(): readonly ProviderInfo[];
  refreshProviderAccount(providerId: ProviderInfo["id"]): Promise<void>;
}

export interface ReviewRoute {
  modelSelection: ModelSelection;
  provider: ProviderInfo;
  budgetApplies: boolean;
  identity: string;
}

export function reviewFailureMessage(message: string): string {
  return clipCodeUnits(message, 500).replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, " ").trim()
    || "This reviewer could not finish.";
}

export function unavailableReviewRoute(member: ReviewTeamMember, reason: string): RuntimeRequestError {
  return new RuntimeRequestError(`${member.role} · ${reviewerRouteLabel(member)} — ${reviewFailureMessage(reason)}`, USER_CORRECTABLE_REQUEST);
}

export function checkSavedReviewRoute(dependencies: ReviewRouteDependencies, member: ReviewTeamMember): void {
  try {
    const profile = dependencies.backendProfileController.detail(member.route.backendProfileId);
    const provider = dependencies.providerInfo().find(({ id }) => id === profile?.providerId);
    const reason = reviewRouteProblem(member, profile, provider, "save");
    if (reason) throw new RuntimeRequestError(reason);
  } catch (error) {
    throw unavailableReviewRoute(member, publicRuntimeError(error));
  }
}

export function resolveReviewRoute(
  dependencies: ReviewRouteDependencies,
  conversation: Conversation,
  member: ReviewTeamMember,
  candidate?: ProviderRunInput,
): ReviewRoute {
  const { route } = member;
  const controller = dependencies.backendProfileController;
  const providerId = providerIdForHarness(route.harnessId);
  const provider = dependencies.providerInfo().find(({ id }) => id === providerId);
  try {
    const profile = controller.detail(route.backendProfileId);
    const reason = reviewRouteProblem(member, profile, provider, "run");
    if (reason || !provider || !providerId) throw new RuntimeRequestError(reason ?? "The provider is unavailable.");
    const negotiatesAuth = provider.authState === "unknown" && (provider.id === "pi" || provider.id === "opencode");
    if (profile.preset === "native" && !negotiatesAuth && provider.authState !== "authenticated" && provider.authState !== "configured") {
      throw new RuntimeRequestError(provider.statusMessage || "Check the selected account in Settings → Agents.");
    }
    const selection = resolveRouteSelection(controller, conversation, {
      providerId,
      backendProfileId: route.backendProfileId,
      modelId: route.modelId,
      reasoningEffort: route.reasoningEffort,
    }, () => profile);
    const resolved = dependencies.providers.resolveModelRoute(selection);
    const matchesBackend = (backend: ProviderRunInput["backendProfile"]) =>
      backend.enabled && backend.id === route.backendProfileId && backend.configurationRevision === member.backendRevision
      && backend.endpointIdentity === profile.endpointIdentity && backend.authenticationMode === profile.authenticationMode
      && backend.protocol === profile.protocol && backend.source === profile.source;
    if (selection.harnessId !== route.harnessId || resolved.harnessId !== route.harnessId
      || selection.backendProfileId !== route.backendProfileId || selection.backendConfigurationRevision !== member.backendRevision
      || !matchesBackend(resolved.backendProfile)
      || (candidate && (!matchesBackend(candidate.backendProfile) || candidate.providerId !== providerId
        || candidate.harnessId !== route.harnessId || candidate.model !== route.modelId || candidate.toolPolicy !== "none"
        || candidate.modelSelection.modelId !== route.modelId || candidate.modelSelection.reasoningEffort !== route.reasoningEffort
        || (candidate.reasoningEffort ?? null) !== route.reasoningEffort))
      || resolved.providerId !== providerId || selection.modelId !== route.modelId
      || selection.reasoningEffort !== route.reasoningEffort || Object.keys(selection.providerOptions).length > 0) {
      throw new RuntimeRequestError("The exact saved route could not be verified. Select the model and effort again.");
    }
    const identity = JSON.stringify([
      provider.executable, provider.version, profile.endpointIdentity, profile.authenticationMode,
      profile.protocol, profile.source, selection.contextWindowOverride,
      profile.preset === "native" ? provider.accountKind : [profile.credentialGeneration, profile.routing],
    ]);
    return { provider, modelSelection: selection, budgetApplies: claudeSpendLimitApplies(resolved), identity };
  } catch (error) {
    throw unavailableReviewRoute(member, publicRuntimeError(error));
  }
}

export function recheckReviewRoute(
  dependencies: ReviewRouteDependencies,
  conversation: Conversation,
  member: ReviewTeamMember,
  previous: ReviewRoute,
  candidate?: ProviderRunInput,
): void {
  const current = resolveReviewRoute(dependencies, conversation, member, candidate);
  if (current.identity !== previous.identity || current.budgetApplies !== previous.budgetApplies) {
    throw unavailableReviewRoute(member, "The selected backend changed before launch.");
  }
}

export async function checkReviewRoutes(
  dependencies: ReviewRouteDependencies,
  conversation: Conversation,
  team: ReviewTeam,
  signal: AbortSignal,
): Promise<Map<ReviewTeamMember, ReviewRoute>> {
  const routes = new Map(team.members.map((member) => [member, resolveReviewRoute(dependencies, conversation, member)]));
  const refreshed = new Set<ProviderInfo["id"]>();
  for (const [member, { provider, modelSelection }] of routes) {
    signal.throwIfAborted();
    try {
      if (modelSelection.backendProfileId === providerNativeBackendProfile(provider.id).id && !refreshed.has(provider.id)) {
        await abortable(dependencies.refreshProviderAccount(provider.id), signal);
        signal.throwIfAborted();
        refreshed.add(provider.id);
      }
      const current = dependencies.providerInfo().find(({ id }) => id === provider.id);
      const readiness = await abortable(dependencies.backendProfileController.readiness(modelSelection, current), signal);
      if (readiness ? !readiness.ready : !current?.canRun) {
        throw new RuntimeRequestError(readiness?.message ?? current?.statusMessage ?? "The selected agent is unavailable.");
      }
    } catch (error) {
      throw unavailableReviewRoute(member, publicRuntimeError(error));
    }
  }
  signal.throwIfAborted();
  for (const [member, route] of routes) recheckReviewRoute(dependencies, conversation, member, route);
  return routes;
}
