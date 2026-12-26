import { afterEach, describe, expect, it } from "vitest";

import {
  forgetTranscriptPosition,
  readTranscriptPosition,
  rememberTranscriptLayout,
  rememberTranscriptPosition,
  type TranscriptLayout,
  type TranscriptPosition,
} from "../../src/renderer/src/utils/transcriptPosition";

const reading: TranscriptPosition = { rowId: "row", viewportOffset: -12, scrollTop: 640, wasFollowing: false };
const layout: TranscriptLayout = {
  estimateKey: "880:default:default",
  estimateLayout: { availableWidth: 880, interfaceScale: "default", responseDensity: "default" },
  scrollOffset: 640,
  measurements: [{ index: 0, key: "row", start: 0, size: 300, end: 300, lane: 0 }],
};
const ids = Array.from({ length: 10 }, (_, index) => `chat-${index}`);

afterEach(() => {
  for (const id of ids) forgetTranscriptPosition(id);
});

describe("transcript position memory", () => {
  it("keeps a layout with the position it was measured for", () => {
    rememberTranscriptLayout("chat-0", layout);
    expect(readTranscriptPosition("chat-0")).toBeUndefined();

    rememberTranscriptPosition("chat-0", reading);
    rememberTranscriptLayout("chat-0", layout);
    expect(readTranscriptPosition("chat-0")).toEqual({ ...reading, layout });

    rememberTranscriptPosition("chat-0", { ...reading, scrollTop: 700 });
    expect(readTranscriptPosition("chat-0")).toEqual({ ...reading, scrollTop: 700 });
  });

  it("keeps the layouts of the chats left most recently and every position", () => {
    for (const id of ids) {
      rememberTranscriptPosition(id, reading);
      rememberTranscriptLayout(id, layout);
    }
    expect(ids.map((id) => readTranscriptPosition(id)?.layout !== undefined)).toEqual([
      false, false, true, true, true, true, true, true, true, true,
    ]);
    expect(ids.every((id) => readTranscriptPosition(id)?.rowId === "row")).toBe(true);
  });
});
