import { randomUUID } from "node:crypto";

import type { ProviderCustomAgentInput } from "./contracts";
import { plainObjectOrNull } from "../../shared/plain-object";

export const OPENCODE_CONFIG_CONTENT = "OPENCODE_CONFIG_CONTENT";

type JsonRecord = Record<string, unknown>;

function inheritedConfig(value: string | undefined): JsonRecord {
  if (!value) return {};
  try {
    return plainObjectOrNull(JSON.parse(value)) ?? {};
  } catch {
    return {};
  }
}

function openCodeCustomAgentConfig(
  customAgent: ProviderCustomAgentInput,
  inherited: JsonRecord = {},
): JsonRecord {
  return {
    ...inherited,
    agent: {
      ...plainObjectOrNull(inherited.agent),
      [customAgent.nativeName]: {
        mode: "subagent",
        description: customAgent.description,
        prompt: customAgent.instructions,
      },
    },
  };
}

function substitutionInertJson(value: string): string {
  return JSON.stringify(value).replace(/\{(?=(?:env|file):)/gu, "\\u007b");
}

function openCodeCustomAgentConfigContent(
  customAgent: ProviderCustomAgentInput,
  inherited: JsonRecord = {},
): string {
  const marker = `inertia-agent-text-${randomUUID()}`;
  const fields = { description: `${marker}-description`, instructions: `${marker}-instructions` };
  return JSON.stringify(openCodeCustomAgentConfig({ ...customAgent, ...fields }, inherited))
    .replace(JSON.stringify(fields.description), () => substitutionInertJson(customAgent.description))
    .replace(JSON.stringify(fields.instructions), () => substitutionInertJson(customAgent.instructions));
}

export function openCodeCustomAgentEnvironment(
  environment: NodeJS.ProcessEnv,
  customAgent: ProviderCustomAgentInput | undefined,
): NodeJS.ProcessEnv {
  if (!customAgent) return environment;
  const inheritedKeys = Object.keys(environment)
    .filter((key) => key.toUpperCase() === OPENCODE_CONFIG_CONTENT);
  const inherited = inheritedConfig(inheritedKeys.map((key) => environment[key]).find(Boolean));
  const rest = Object.fromEntries(
    Object.entries(environment).filter(([key]) => !inheritedKeys.includes(key)),
  );
  return {
    ...rest,
    [OPENCODE_CONFIG_CONTENT]: openCodeCustomAgentConfigContent(customAgent, inherited),
  };
}
