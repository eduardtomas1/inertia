import type { InterfaceScale, ResponseDensity } from "@shared/contracts";
import type { VirtualItem } from "@tanstack/react-virtual";

export interface TranscriptEstimateLayout {
  availableWidth: number;
  interfaceScale: InterfaceScale;
  responseDensity: ResponseDensity;
}

export interface TranscriptLayout {
  estimateKey: string;
  estimateLayout: TranscriptEstimateLayout;
  scrollOffset: number;
  measurements: VirtualItem[];
}

export interface TranscriptPosition {
  rowId: string | null;
  viewportOffset: number;
  scrollTop: number;
  wasFollowing: boolean;
  layout?: TranscriptLayout;
}

// Window-local navigation memory, with no transcript text or durable profile
// writes. Survives pane remounts.
const positions = new Map<string, TranscriptPosition>();
const MAX_POSITIONS = 100;
const MAX_LAYOUTS = 8;

export function readTranscriptPosition(conversationId: string | null): TranscriptPosition | undefined {
  return conversationId ? positions.get(conversationId) : undefined;
}

export function rememberTranscriptPosition(conversationId: string, position: TranscriptPosition): void {
  positions.delete(conversationId);
  positions.set(conversationId, position);
  if (positions.size > MAX_POSITIONS) positions.delete(positions.keys().next().value!);
}

export function rememberTranscriptLayout(conversationId: string, layout: TranscriptLayout): void {
  const position = positions.get(conversationId);
  if (!position) return;
  rememberTranscriptPosition(conversationId, { ...position, layout });
  const withLayout = [...positions.keys()].filter((id) => positions.get(id)?.layout !== undefined);
  for (const id of withLayout.slice(0, -MAX_LAYOUTS)) {
    const { rowId, viewportOffset, scrollTop, wasFollowing } = positions.get(id)!;
    positions.set(id, { rowId, viewportOffset, scrollTop, wasFollowing });
  }
}

export function forgetTranscriptPosition(conversationId: string): void {
  positions.delete(conversationId);
}
