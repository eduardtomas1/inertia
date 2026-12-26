import { createContext } from "react";
import type { SecretRequestCommandRunner } from "../../utils/response-timeline/secretRequests";

interface SecretRequestContextValue {
  conversationId: string;
  onCommand?: SecretRequestCommandRunner;
}

export const SecretRequestContext = createContext<SecretRequestContextValue>({ conversationId: "" });
