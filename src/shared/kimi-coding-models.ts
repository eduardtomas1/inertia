export const KIMI_CODING_MODEL_IDS = [
  "k3",
  "k3-256k",
  "kimi-for-coding",
  "kimi-for-coding-highspeed",
] as const;

export type KimiCodingModelId = (typeof KIMI_CODING_MODEL_IDS)[number];

interface KimiCodingModelDefinition {
  id: KimiCodingModelId;
  displayName: string;
  supportedContextWindows: readonly number[];
}

export const KIMI_CODING_MODELS: readonly KimiCodingModelDefinition[] = [
  {
    id: "k3",
    displayName: "K3",
    supportedContextWindows: [262_144, 1_048_576],
  },
  {
    id: "k3-256k",
    displayName: "K3 256K",
    supportedContextWindows: [262_144],
  },
  {
    id: "kimi-for-coding",
    displayName: "Kimi for Coding",
    supportedContextWindows: [262_144],
  },
  {
    id: "kimi-for-coding-highspeed",
    displayName: "Kimi for Coding High-speed",
    supportedContextWindows: [262_144],
  },
] as const;

export function kimiCodingModelDisplayName(modelId: string): string {
  return KIMI_CODING_MODELS.find((model) => model.id === modelId)?.displayName
    ?? modelId;
}

export function isKimiCodingModelId(value: string): value is KimiCodingModelId {
  return (KIMI_CODING_MODEL_IDS as readonly string[]).includes(value);
}

export function kimiModelSupportsContextWindow(
  modelId: string,
  contextWindowTokens: number | null,
): boolean {
  if (!isKimiCodingModelId(modelId) || contextWindowTokens === null) return false;
  return KIMI_CODING_MODELS
    .find((model) => model.id === modelId)
    ?.supportedContextWindows.includes(contextWindowTokens) === true;
}
