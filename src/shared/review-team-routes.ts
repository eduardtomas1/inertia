import type { ModelBackendProfileView, ProviderInfo } from "./contracts";
import { providerIdForHarness } from "./model-routing";
import { exactReviewModel, type ReviewTeamMember } from "./review-teams";
import { usageWindowReach } from "./usage-window-reach";
import { supportsToolFreeReview } from "./watcher-policy";

export function reviewerRouteLabel(member: ReviewTeamMember): string {
  const { modelLabel, route } = member;
  const effort = route.reasoningEffort;
  return effort ? `${modelLabel} · ${effort.charAt(0).toUpperCase()}${effort.slice(1)}` : modelLabel;
}

export function reviewRouteProblem(
  member: ReviewTeamMember,
  profile: ModelBackendProfileView | undefined,
  provider: ProviderInfo | undefined,
  mode: "save" | "run" = "run",
): string | null {
  const { route } = member;
  if (!profile || profile.id !== route.backendProfileId || profile.harnessId !== route.harnessId
    || providerIdForHarness(route.harnessId) !== profile.providerId) {
    return `Backend ${route.backendProfileId} is unavailable. Select another backend.`;
  }
  if (!supportsToolFreeReview(route.harnessId, provider?.version, provider?.capabilityContract?.installedVersion)) {
    return "This agent cannot run tool-free team reviews. Refresh it in Settings → Agents or choose another provider.";
  }
  if (!profile.enabled) return `${profile.displayName} is disabled in Settings.`;
  const model = profile.models.find(({ id }) => id === route.modelId);
  if (!model || !exactReviewModel(model.id) || model.displayName !== member.modelLabel) {
    return `${member.modelLabel} is no longer offered by ${profile.displayName}. Choose a model again.`;
  }
  if (route.reasoningEffort !== null && !model.reasoningOptions.some(({ value }) => value === route.reasoningEffort)) {
    return `${member.modelLabel} does not offer ${route.reasoningEffort} effort.`;
  }
  if (profile.configurationRevision !== member.backendRevision
    || (profile.preset !== "native" && profile.updatedAt !== member.backendUpdatedAt)) {
    return `${profile.displayName} changed. Select the backend again to confirm its configuration.`;
  }
  if (mode === "save") return null;
  if (profile.preset !== "native") {
    if (profile.authState === "missing" || profile.authState === "unavailable") {
      return `The ${profile.displayName} credential is unavailable. Check Settings → Agents.`;
    }
    const compatibility = model.compatibility;
    if (compatibility.state === "unavailable" && compatibility.reasonCode !== "probe-stale"
      && compatibility.reasonCode !== "probe-required") {
      return `${member.modelLabel} is unavailable. ${compatibility.reason}`;
    }
  }
  if (!provider || provider.id !== profile.providerId || !provider.available || provider.installState !== "installed"
    || provider.updateRequired || (profile.preset === "native" && !provider.canRun)) {
    return provider?.statusMessage || `${profile.displayName} is unavailable. Check Settings → Agents.`;
  }
  const contract = provider.capabilityContract;
  if (contract?.harnessId === route.harnessId) {
    if (!contract.installationVerified) return `Refresh ${provider.label} in Settings → Agents to verify this installation.`;
    const unsupported = contract.capabilities?.find(({ id, state }) => state === "unsupported"
      && (id === "plans" || id === "text-streaming" || (id === "reasoning" && route.reasoningEffort !== null)));
    if (unsupported) return `${provider.label} does not support ${unsupported.id} for this review.`;
  }
  if (profile.preset === "native") {
    const advertised = provider.models.find(({ id }) => id === route.modelId);
    if (!advertised || provider.metadataState.models.freshness !== "fresh") {
      return `Refresh ${profile.displayName} in Settings → Agents to verify ${member.modelLabel}.`;
    }
    if (advertised.label !== member.modelLabel || (route.reasoningEffort !== null
      && !advertised.reasoningOptions.some(({ value }) => value === route.reasoningEffort))) {
      return `${reviewerRouteLabel(member)} is no longer offered. Check the model and effort.`;
    }
    if (provider.metadataState.rateLimits.freshness === "fresh") {
      for (const limit of provider.rateLimits) {
        if (limit.remainingPercent > 0 || (limit.resetsAt && Date.parse(limit.resetsAt) <= Date.now())) continue;
        const reach = usageWindowReach(limit, [route.modelId, member.modelLabel]);
        if (reach === "other-model") continue;
        if (reach === "unconfirmed") return `Refresh ${provider.label} to check whether its ${limit.label} limit applies to ${member.modelLabel}.`;
        return `${profile.displayName} reached its ${limit.label} usage limit.`;
      }
    }
  }
  return null;
}
