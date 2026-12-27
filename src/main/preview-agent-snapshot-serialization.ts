import { MAX_AGENT_BROWSER_TEXT_BYTES } from "../shared/agent-browser.js";
import {
  agentBrowserSnapshotNextStep,
  nearestAgentBrowserElements,
  type AgentBrowserSnapshotOmission,
} from "../shared/agent-browser-snapshot.js";
import { plainObject } from "../shared/plain-object.js";

export const MAX_PAGE_TEXT_CHARS = 12_000;
const NOT_INSPECTED_REGIONS = ["frames", "shadow-roots"] as const;

export type AgentPageNotInspected = (typeof NOT_INSPECTED_REGIONS)[number];

export function boundedString(value: unknown, maximum: number): string {
  return typeof value === "string" ? value.slice(0, maximum) : "";
}

function viewport(value: unknown): Record<string, number> {
  if (!plainObject(value)) return {};
  const entries = ["width", "height", "scrollX", "scrollY"]
    .flatMap((key) => {
      const candidate = value[key];
      return typeof candidate === "number" && Number.isFinite(candidate)
        ? [[key, candidate] as const]
        : [];
    });
  return Object.fromEntries(entries);
}

export function notInspected(value: unknown): AgentPageNotInspected[] {
  return Array.isArray(value)
    ? NOT_INSPECTED_REGIONS.filter((region) => value.includes(region))
    : [];
}

function omittedCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function serializedSnapshot(
  value: Record<string, unknown>,
  text: string,
  elements: readonly unknown[],
  extras: Readonly<Record<string, unknown>>,
): string {
  const regions = notInspected(value.notInspected);
  const sourceText = boundedString(value.text, MAX_PAGE_TEXT_CHARS);
  const sourceElements = Array.isArray(value.elements) ? value.elements : [];
  const readLimitReached = value.readLimitReached === true;
  const omitted: AgentBrowserSnapshotOmission = {
    textChars: omittedCount(value.omittedTextChars)
      + Math.max(0, (typeof value.text === "string" ? value.text.length : 0) - MAX_PAGE_TEXT_CHARS)
      + sourceText.length - text.length,
    elements: omittedCount(value.omittedElements) + sourceElements.length - elements.length,
  };
  const reportOmission = readLimitReached || omitted.textChars > 0 || omitted.elements > 0;
  return JSON.stringify({
    title: boundedString(value.title, 300),
    url: boundedString(value.url, 4_096),
    viewport: viewport(value.viewport),
    text,
    elements,
    ...(reportOmission ? { omitted, nextStep: agentBrowserSnapshotNextStep(readLimitReached) } : {}),
    ...(regions.length > 0 ? { notInspected: regions } : {}),
    ...(value.errorPage === true ? { errorPage: true } : {}),
    ...extras,
  });
}

/** Keep semantic JSON intact at the exact downstream host-tool byte limit. */
export function serializeAgentPageSnapshot(
  value: unknown,
  extras: Readonly<Record<string, unknown>> = {},
): string {
  if (!plainObject(value) || !Array.isArray(value.elements)) {
    throw new Error("The semantic browser snapshot was malformed.");
  }
  const sourceText = boundedString(value.text, MAX_PAGE_TEXT_CHARS);
  const sourceElements = value.elements;
  const byteLength = (candidate: string): number => Buffer.byteLength(candidate, "utf8");
  let text = sourceText;
  let elements = sourceElements;
  let serialized = serializedSnapshot(value, text, elements, extras);
  if (byteLength(serialized) <= MAX_AGENT_BROWSER_TEXT_BYTES) return serialized;

  text = text.slice(0, 4_000);
  let low = 0;
  let high = sourceElements.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = serializedSnapshot(
      value,
      text,
      nearestAgentBrowserElements(sourceElements, middle, value.viewport),
      extras,
    );
    if (byteLength(candidate) <= MAX_AGENT_BROWSER_TEXT_BYTES) low = middle;
    else high = middle - 1;
  }
  elements = nearestAgentBrowserElements(sourceElements, low, value.viewport);
  serialized = serializedSnapshot(value, text, elements, extras);
  if (byteLength(serialized) > MAX_AGENT_BROWSER_TEXT_BYTES) {
    throw new Error("The semantic browser snapshot exceeded its bounded result size.");
  }
  return serialized;
}
