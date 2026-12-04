import { readFileSync } from "node:fs";

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RuntimeComposerQueuedActions } from "../../src/renderer/src/components/composer/RuntimeComposerQueuedActions";
import type { QueueCommandRunner } from "../../src/renderer/src/components/composer/runtimeQueueClient";
import type { MessageQueueResult, QueuedMessage } from "../../src/shared/queued-messages";

const conversationId = "61616161-6161-4161-8161-616161616161";
const entry = (index: number): QueuedMessage => ({
  id: `6262626${index}-6262-4262-8262-626262626262`,
  conversationId,
  content: `Future prompt ${index}`,
  attachments: [],
  state: "waiting",
  createdAt: "2026-12-03T10:00:00.000Z",
  error: null,
  turnId: null,
  userMessageId: null,
});

describe("queued messages as future bubbles", () => {
  it("renders the queue into the timeline slot with its row actions", async () => {
    const slot = document.createElement("div");
    slot.className = "timeline-queue-slot";
    document.body.append(slot);
    const result: MessageQueueResult = { kind: "message.queue", conversationId, entries: [entry(1), entry(2)], receipt: null };
    const run = vi.fn<QueueCommandRunner>().mockResolvedValue(result);
    try {
      render(
        <RuntimeComposerQueuedActions
          conversationId={conversationId}
          onCommand={run}
          canSend
          running
          latestTurnId="turn-running"
          latestTurnStatus="running"
          queueHost={slot}
        />,
      );
      const list = await screen.findByRole("list", { name: "Queued messages" });
      expect(slot.contains(list)).toBe(true);
      const rows = within(list).getAllByRole("listitem");
      expect(rows.map((row) => row.querySelector(".composer-queue-copy")?.textContent)).toEqual(["Future prompt 1", "Future prompt 2"]);
      expect(within(rows[1]!).getByRole("button", { name: "Remove queued message 2 of 2" })).toBeInTheDocument();
    } finally {
      slot.remove();
    }
  });

  it("draws dashed, unfilled bubbles on the chat lane with tokens and motion fallbacks", () => {
    const css = readFileSync("src/renderer/src/components/TimelineQueue.css", "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu);
    expect(css).not.toMatch(/transition:[^;]*height/u);
    expect(css).not.toContain("mask-image");
    expect(css).toMatch(/\.timeline-queue-slot \{[^}]*max-width: var\(--chat-lane\);/u);
    expect(css).toMatch(/\.timeline-queue-slot \.composer-queue-item \{[^}]*border: 1px dashed var\(--line-strong\);[^}]*background: transparent;/u);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
  });
});
