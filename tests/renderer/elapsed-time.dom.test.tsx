import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReasoningSpan } from "../../src/renderer/src/components/response-timeline/thinking";
import { TaskCreatedNotice } from "../../src/renderer/src/components/tasks/TaskCreatedNotice";
import { TASK_CREATED_NOTICE_LIFETIME_MS } from "../../src/renderer/src/components/tasks/taskCreation";
import { pendingAssistantCitationFocus, requestAssistantCitationFocus } from "../../src/renderer/src/utils/assistantCitationFocus";
import { requestBackgroundTaskReveal, takeBackgroundTaskReveal } from "../../src/renderer/src/utils/backgroundTaskReveal";
import { openPanelTabSurface, takePendingReopen } from "../../src/renderer/src/utils/closedPanelTabs";
import { pendingMessageSearchFocus, requestMessageSearchFocus } from "../../src/renderer/src/utils/messageSearchFocus";
import { FRESH_REQUEST_WINDOW_MS, isFreshRequest, noteRequestSent } from "../../src/renderer/src/utils/requestLiftOff";
import { pendingTimelineFocus, requestTimelineFocus } from "../../src/renderer/src/utils/timelineFocus";
import type { AssistantCitation } from "../../src/shared/assistant-citations";

const conversationId = "chat";
const HOUR_MS = 60 * 60 * 1_000;

const handoffs: { name: string; lifetimeMs: number; request: () => void; pending: () => boolean }[] = [
  {
    name: "a turn to scroll to",
    lifetimeMs: 10_000,
    request: () => requestTimelineFocus({ conversationId, turnId: "turn" }),
    pending: () => pendingTimelineFocus(conversationId) !== null,
  },
  {
    name: "a search result to show",
    lifetimeMs: 10_000,
    request: () => requestMessageSearchFocus({ projectId: "project", conversationId, turnId: null, messageId: "message" }),
    pending: () => pendingMessageSearchFocus(conversationId) !== null,
  },
  {
    name: "a cited response to show",
    lifetimeMs: 10_000,
    request: () => requestAssistantCitationFocus({ conversationId, messageId: "message" } as AssistantCitation, "origin"),
    pending: () => pendingAssistantCitationFocus(conversationId) !== null,
  },
  {
    name: "a background task to reveal",
    lifetimeMs: 10_000,
    request: () => requestBackgroundTaskReveal({ conversationId, turnId: "turn" }),
    pending: () => takeBackgroundTaskReveal(conversationId) !== null,
  },
  {
    name: "a panel tab to open",
    lifetimeMs: 10_000,
    request: () => openPanelTabSurface(conversationId, "files"),
    pending: () => takePendingReopen(conversationId) !== null,
  },
  {
    name: "a message that was just sent",
    lifetimeMs: FRESH_REQUEST_WINDOW_MS,
    request: () => noteRequestSent(conversationId, "Ship it"),
    pending: () => isFreshRequest(conversationId, "Ship it"),
  },
];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("durations while the system clock is changed", () => {
  it.each(handoffs)("keeps $name when the clock jumps either way", ({ request, pending }) => {
    for (const jump of [HOUR_MS, -HOUR_MS]) {
      request();
      vi.setSystemTime(Date.now() + jump);
      expect(pending()).toBe(true);
    }
  });

  it.each(handoffs)("lets go of $name after its lifetime when the clock stands still", ({ lifetimeMs, request, pending }) => {
    const stopped = Date.now();
    request();
    vi.advanceTimersByTime(lifetimeMs + 1);
    vi.setSystemTime(stopped);
    expect(pending()).toBe(false);
  });

  it("measures thinking by elapsed time and keeps its start on the wall clock", () => {
    vi.setSystemTime(Date.parse("2026-12-26T09:00:00.000Z"));
    const view = renderHook(({ active }) => useReasoningSpan(active), { initialProps: { active: true } });
    expect(view.result.current).toEqual({ startedAt: "2026-12-26T09:00:00.000Z", durationMs: null });
    act(() => { vi.advanceTimersByTime(4_000); });
    vi.setSystemTime(Date.now() + HOUR_MS);
    view.rerender({ active: false });
    expect(view.result.current.durationMs).toBe(4_000);
    view.rerender({ active: true });
    expect(view.result.current).toEqual({ startedAt: "2026-12-26T10:00:00.000Z", durationMs: null });
  });

  it("gives a held notice back exactly the time it had left", () => {
    const onDismiss = vi.fn();
    render(
      <TaskCreatedNotice
        notice={{ id: 1, returnFocus: null } as unknown as React.ComponentProps<typeof TaskCreatedNotice>["notice"]}
        onOpenTasks={vi.fn()}
        onDismiss={onDismiss}
      />,
    );
    act(() => { vi.advanceTimersByTime(TASK_CREATED_NOTICE_LIFETIME_MS - 1_000); });
    vi.setSystemTime(Date.now() - HOUR_MS);
    const open = screen.getByRole("status").querySelector("button")!;
    act(() => open.focus());
    act(() => { vi.advanceTimersByTime(HOUR_MS); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => open.blur());
    act(() => { vi.advanceTimersByTime(999); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
