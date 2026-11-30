import { expandAssistantCitationsForProvider } from "../../shared/assistant-citations";
import { scrubSubagentSecrets } from "../provider/subagent-trace";
import { neutralizeUntrustedAgentText } from "./untrusted-agent-text";

export function sanitizeHistoricalCitationField(value: string): string {
  return neutralizeUntrustedAgentText(scrubSubagentSecrets(value.replace(/\0/gu, "").replace(/\r\n?/gu, "\n")));
}

export function projectHistoricalCitations(text: string): string {
  return expandAssistantCitationsForProvider(text, sanitizeHistoricalCitationField);
}
