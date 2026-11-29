import { Users } from "lucide-react";
import { providerIconDefinition } from "../../utils/providerIcons";
import { ProviderBrandIcon } from "../ProviderBrandIcon";

export function DelegatedAgentIcon({ providerId, size }: { providerId: string; size: number }): React.JSX.Element {
  return providerIconDefinition(providerId)
    ? <ProviderBrandIcon providerId={providerId} size={size} decorative />
    : <Users size={size} aria-hidden="true" data-provider-icon-fallback="agent" />;
}
