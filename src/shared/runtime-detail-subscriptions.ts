export const RUNTIME_PANE_DETAIL_SUBSCRIPTION_OWNERS = [
  "primary",
  "secondary",
  "tertiary",
  "quaternary",
] as const;

export const RUNTIME_COMPANION_DETAIL_SUBSCRIPTION_OWNERS = [
  "primary-agent",
  "secondary-agent",
  "tertiary-agent",
  "quaternary-agent",
] as const;

export const RUNTIME_DETAIL_SUBSCRIPTION_OWNERS = [
  ...RUNTIME_PANE_DETAIL_SUBSCRIPTION_OWNERS,
  ...RUNTIME_COMPANION_DETAIL_SUBSCRIPTION_OWNERS,
] as const;

export const MAX_RUNTIME_DETAIL_SUBSCRIPTIONS:
  (typeof RUNTIME_DETAIL_SUBSCRIPTION_OWNERS)["length"] = 8;

export type RuntimeDetailSubscriptionOwner =
  (typeof RUNTIME_DETAIL_SUBSCRIPTION_OWNERS)[number];

export type RuntimePaneDetailSubscriptionOwner =
  (typeof RUNTIME_PANE_DETAIL_SUBSCRIPTION_OWNERS)[number];

export type RuntimeCompanionDetailSubscriptionOwner =
  (typeof RUNTIME_COMPANION_DETAIL_SUBSCRIPTION_OWNERS)[number];

export function companionDetailSubscriptionOwner(
  owner: RuntimePaneDetailSubscriptionOwner,
): RuntimeCompanionDetailSubscriptionOwner {
  return `${owner}-agent`;
}

export function isCompanionDetailSubscriptionOwner(
  owner: RuntimeDetailSubscriptionOwner,
): owner is RuntimeCompanionDetailSubscriptionOwner {
  return (RUNTIME_COMPANION_DETAIL_SUBSCRIPTION_OWNERS as readonly string[]).includes(owner);
}

export interface RuntimePaneSubscription {
  owner: RuntimeDetailSubscriptionOwner;
  conversationId: string;
}
