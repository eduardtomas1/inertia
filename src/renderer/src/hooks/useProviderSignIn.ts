import { useCallback, useMemo, useState } from "react";
import type { AppSettings, ProviderId } from "@shared/contracts";
import type { ProviderAuthMethod } from "@shared/provider";

import type { InertiaConnection } from "./useInertiaConnection";

export function useProviderSignIn(
  { snapshot, status, sendCommand, subscribe }: InertiaConnection,
  { theme, colorTheme, terminalFontSize: fontSize }: AppSettings,
) {
  const [request, setRequest] = useState<{
    providerId: ProviderId;
    method: ProviderAuthMethod;
  } | null>(null);
  const connectProvider = useCallback((
    providerId: ProviderId,
    method: ProviderAuthMethod = "account",
  ) => setRequest({ providerId, method }), []);
  const onClose = useCallback(() => setRequest(null), []);
  const provider = useMemo(
    () => snapshot?.providers.find(({ id }) => id === request?.providerId) ?? null,
    [request?.providerId, snapshot?.providers],
  );
  const method = request?.method ?? "account";
  const signIn = useMemo(
    () => ({ provider, method, status, theme, colorTheme, fontSize, sendCommand, subscribe, onClose }),
    [provider, method, status, theme, colorTheme, fontSize, sendCommand, subscribe, onClose],
  );
  return { signIn, signInRequested: request !== null, connectProvider };
}
