export const DICTATION_SAMPLE_RATE = 16_000;
export const DICTATION_MAX_SECONDS = 300;
export const DICTATION_MAX_SAMPLES = DICTATION_SAMPLE_RATE * DICTATION_MAX_SECONDS;
export const DICTATION_MODELS = [
  { id: "base", name: "Whisper Base", bytes: 84_962_880, description: "Compact · 99 languages" },
  { id: "small", name: "Whisper Small", bytes: 269_751_136, description: "More accurate · 99 languages" },
  { id: "parakeet", name: "Parakeet v3", bytes: 739_508_576, description: "Fast · 25 European languages" },
] as const;
export type DictationModelId = typeof DICTATION_MODELS[number]["id"];

const whisperLanguages = "af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh".split(" ");

export function dictationLanguages(model: DictationModelId): readonly string[] {
  return model === "parakeet" ? [] : whisperLanguages;
}

export interface DictationState {
  installed: DictationModelId[];
  selected: DictationModelId | null;
  language: string;
  downloading: { model: DictationModelId; received: number } | null;
}

export type DictationRequest =
  | { type: "status" }
  | { type: "download"; id: string; model: DictationModelId }
  | { type: "select"; model: DictationModelId; language: string }
  | { type: "remove"; model: DictationModelId }
  | { type: "prepare"; id: string }
  | { type: "transcribe"; id: string; samples: Int16Array }
  | { type: "cancel"; id: string };

export type DictationReply =
  | { type: "state"; state: DictationState }
  | { type: "ready" }
  | { type: "transcript"; text: string }
  | { type: "cancelled" }
  | { type: "error"; message: string };

export type DictationBridge = (request: DictationRequest) => Promise<DictationReply>;
