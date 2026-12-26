import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DuoJudgeNotice } from "../../src/renderer/src/components/DuoJudgeNotice";
import {
  DuoJudgeNoticeContext,
  DuoJudgeNoticeSlot,
} from "../../src/renderer/src/components/DuoJudgeNoticeContext";
import type {
  DuoConversationComparison,
  DuoJudgeNotices,
} from "../../src/renderer/src/hooks/useDuoLaunchWatch";
import type {
  DuoComparisonState,
  ThreadStatus,
} from "../../src/shared/contracts";
import { ChatHarness, StatusHarness, queryStatusItem, statusItem, statusPanel } from "./support/status-surface";

const launchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const judgeConversationId = "77777777-7777-4777-8777-777777777777";

function entry(
  role: "judge" | "side",
  state: DuoComparisonState,
  error: string | null = null,
  conversationId: string | null = judgeConversationId,
  othersFinished = false,
): DuoConversationComparison {
  return {
    launchId,
    role,
    sideStarted: role === "side",
    othersFinished,
    comparison: { state, conversationId, turnId: null, attempt: 1, error },
  };
}

function renderNotice(
  value: DuoConversationComparison,
  {
    conversationStatus = "idle",
    pendingAction = null,
  }: {
    conversationStatus?: ThreadStatus;
    pendingAction?: "retry" | "cancel" | null;
  } = {},
) {
  const handlers = {
    onRetry: vi.fn(),
    onCancel: vi.fn(),
    onOpenJudge: vi.fn(),
    onReadVerdict: vi.fn(),
    onDismiss: vi.fn(),
  };
  const view = render(
    <StatusHarness>
      <DuoJudgeNotice
        entry={value}
        conversationStatus={conversationStatus}
        pendingAction={pendingAction}
        {...handlers}
      />
    </StatusHarness>,
  );
  return { ...view, ...handlers };
}

function noticeButtons(): string[] {
  return [...statusItem().querySelectorAll(".status-actions button")].map((button) => button.textContent ?? "");
}

function title(): Element | null {
  return statusItem().querySelector(".status-title");
}

function detail(): Element | null {
  return statusItem().querySelector(".status-detail");
}

describe("Duo judge notice", () => {
  it("tells the judge chat it is waiting for both chats", () => {
    const { onCancel } = renderNotice(entry("judge", "waiting"));
    const notice = statusItem();
    expect(notice).toHaveAttribute("data-status-kind", "routine");
    expect(notice).toHaveAttribute("data-status-tone", "neutral");
    expect(notice).toHaveAttribute("data-duo-judge-notice", "muted");
    expect(notice.querySelector("svg.lucide-columns-2")).not.toBeNull();
    expect(title()).toHaveTextContent(/^Waiting for both chats to finish$/u);
    expect(detail()).toBeNull();
    expect(noticeButtons()).toEqual(["Cancel judge"]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel judge" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("tells a finished side chat it is waiting for the other chat", () => {
    const { onOpenJudge } = renderNotice(entry("side", "waiting"));
    expect(title()).toHaveTextContent(/^Waiting for the other chat$/u);
    expect(detail()).toBeNull();
    expect(noticeButtons()).toEqual(["Open judge"]);
    fireEvent.click(screen.getByRole("button", { name: "Open judge" }));
    expect(onOpenJudge).toHaveBeenCalledWith(judgeConversationId);
  });

  it.each([
    ["judge", "Cancel judge"],
    ["side", "Open judge"],
  ] as const)("says the judge is starting on the %s chat once both chats finished", (role, action) => {
    renderNotice(entry(role, "waiting", null, judgeConversationId, true));
    expect(title()).toHaveTextContent(/^Judge is starting$/u);
    expect(detail()).toBeNull();
    expect(noticeButtons()).toEqual([action]);
  });

  it("stays hidden on a side chat until its own turn finishes", () => {
    renderNotice(entry("side", "waiting"), {
      conversationStatus: "running",
    });
    expect(queryStatusItem()).toBeNull();
  });

  it("warns on both chats while the judge waits for its folder", () => {
    const notice = "The judge is waiting for its folder.";
    renderNotice(entry("judge", "waiting", notice));
    expect(statusItem()).toHaveAttribute("data-status-tone", "attention");
    expect(title()).toHaveTextContent(/^Judge is waiting for its folder$/u);
    expect(detail()).toBeNull();
    expect(noticeButtons()).toEqual(["Cancel judge"]);
    cleanup();

    renderNotice(entry("side", "waiting", notice));
    expect(title()).toHaveTextContent("Judge is waiting for its folder");
    expect(noticeButtons()).toEqual(["Open judge"]);
  });

  it.each(["dispatching", "running"] as const)(
    "shows a comparing notice only on side chats while %s",
    (state) => {
      renderNotice(entry("judge", state));
      expect(queryStatusItem()).toBeNull();
      cleanup();
      renderNotice(entry("side", state));
      expect(title()).toHaveTextContent("Judge is comparing both chats");
      expect(noticeButtons()).toEqual(["Open judge"]);
    },
  );

  it.each(["judge", "side"] as const)(
    "offers retry and cancel on the %s chat when the judge failed",
    (role) => {
      const cause = "The judge turn failed: provider exited.";
      const { onRetry, onCancel } = renderNotice(entry(role, "failed", cause));
      const notice = statusItem();
      expect(notice).toHaveAttribute("data-status-tone", "danger");
      expect(title()).toHaveTextContent("Judge didn't finish");
      expect(detail()).not.toHaveAttribute("title");
      expect(detail()).toHaveTextContent(/^provider exited\.$/u);
      expect(noticeButtons()).toEqual(["Retry", "Cancel judge"]);
      expect(screen.getByRole("button", { name: "Retry" })).toHaveAttribute("data-emphasis", "primary");
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel judge" }));
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onCancel).toHaveBeenCalledTimes(1);
    },
  );

  it("shows an interrupted judge's saved cause, in full once the pill is opened", () => {
    const cause = "The judge started, but its outcome became uncertain: the app closed.";
    renderNotice(entry("judge", "interrupted", cause));
    expect(statusItem()).toHaveAttribute("data-status-tone", "attention");
    expect(title()).toHaveTextContent(/^Judge was interrupted$/u);
    expect(detail()).toHaveTextContent(cause);
    expect(noticeButtons()).toEqual(["Retry", "Cancel judge"]);
    expect(statusItem()).toHaveAttribute("data-status-form", "pill");
    fireEvent.click(statusItem().querySelector<HTMLElement>(".status-toggle")!);
    expect(statusPanel()).toBeVisible();
    expect(statusPanel()).toHaveTextContent(cause);
  });

  it.each(["failed", "interrupted"] as const)("shows only the status when a %s judge has no saved cause", (state) => {
    renderNotice(entry("judge", state));
    expect(detail()).toBeNull();
    expect(statusItem().querySelector(".status-toggle")).toBeNull();
  });

  it("shows busy labels and holds both actions, without dropping focus, while one runs", () => {
    const { onRetry, onCancel } = renderNotice(entry("judge", "failed", "Failed."), { pendingAction: "retry" });
    const retry = screen.getByRole("button", { name: "Retrying…" });
    const cancel = screen.getByRole("button", { name: "Cancel judge" });
    expect(statusItem()).toHaveAttribute("aria-busy", "true");
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    retry.focus();
    expect(retry).toHaveFocus();
    fireEvent.click(retry);
    fireEvent.click(cancel);
    expect(onRetry).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("labels a running cancellation", () => {
    renderNotice(entry("judge", "waiting"), { pendingAction: "cancel" });
    expect(screen.getByRole("button", { name: "Cancelling…" })).toHaveAttribute("aria-disabled", "true");
  });

  it("holds Open judge until the judge chat exists", () => {
    const { onOpenJudge } = renderNotice(entry("side", "waiting", null, null));
    const open = screen.getByRole("button", { name: "Open judge" });
    expect(open).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(open);
    expect(onOpenJudge).not.toHaveBeenCalled();
  });

  it.each(["completed", "cancelled"] as const)(
    "shows nothing on the judge chat once the comparison is %s",
    (state) => {
      renderNotice(entry("judge", state));
      expect(queryStatusItem()).toBeNull();
    },
  );

  it("keeps a dismissable Verdict is in notice on a finished side chat", () => {
    const { onReadVerdict, onDismiss } = renderNotice(entry("side", "completed"));
    const notice = statusItem();
    expect(title()).toHaveTextContent("Verdict is in");
    expect(notice).toHaveAttribute("data-status-tone", "neutral");
    expect(within(notice).getAllByRole("button").map((button) =>
      button.getAttribute("aria-label") ?? button.textContent))
      .toEqual(["Read verdict", "Dismiss verdict notice"]);
    fireEvent.click(screen.getByRole("button", { name: "Read verdict" }));
    expect(onReadVerdict).toHaveBeenCalledWith(judgeConversationId);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss verdict notice" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("hides a cancelled comparison on side chats", () => {
    renderNotice(entry("side", "cancelled"));
    expect(queryStatusItem()).toBeNull();
  });

  it("forgets a dismissed verdict only for the chat that dismissed it", async () => {
    const sourceA = "11111111-1111-4111-8111-111111111111";
    const sourceB = "22222222-2222-4222-8222-222222222222";
    const dismissed = new Set<string>();
    const notices = (): DuoJudgeNotices => ({
      comparisonForConversation: (conversationId) =>
        conversationId === judgeConversationId
          ? entry("judge", "completed")
          : entry("side", "completed"),
      pendingAction: () => null,
      retry: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      openJudge: vi.fn(),
      verdictDismissed: (launch, conversationId) => dismissed.has(`${launch}:${conversationId}`),
      dismissVerdict: (launch, conversationId) => {
        dismissed.add(`${launch}:${conversationId}`);
        view.rerender(tree());
      },
      alerts: [],
      dismissAlert: vi.fn(),
    });
    const tree = () => (
      <DuoJudgeNoticeContext.Provider value={notices()}>
        {[sourceA, sourceB, judgeConversationId].map((conversationId) => (
          <div key={conversationId} data-testid={conversationId}>
            <StatusHarness>
              <DuoJudgeNoticeSlot conversationId={conversationId} conversationStatus="idle" />
            </StatusHarness>
          </div>
        ))}
      </DuoJudgeNoticeContext.Provider>
    );
    const view = render(tree());
    await screen.findAllByText("Verdict is in", { selector: ".status-title" });
    expect(screen.getAllByText("Verdict is in", { selector: ".status-title" })).toHaveLength(2);
    expect(screen.getByTestId(judgeConversationId).querySelector(".status-item")).toBeNull();

    fireEvent.click(within(screen.getByTestId(sourceA)).getByRole("button", {
      name: "Dismiss verdict notice",
    }));
    expect(dismissed).toEqual(new Set([`${launchId}:${sourceA}`]));
    expect(screen.getByTestId(sourceA).querySelector(".status-item")).toBeNull();
    expect(within(screen.getByTestId(sourceB)).getByText("Verdict is in", { selector: ".status-title" })).toBeVisible();
  });

  it("treats Read verdict as reading the notice for that chat", async () => {
    const sourceA = "11111111-1111-4111-8111-111111111111";
    const sourceB = "22222222-2222-4222-8222-222222222222";
    const dismissed = new Set<string>();
    const openJudge = vi.fn();
    const notices = (): DuoJudgeNotices => ({
      comparisonForConversation: () => entry("side", "completed"),
      pendingAction: () => null,
      retry: vi.fn(async () => undefined),
      cancel: vi.fn(async () => undefined),
      openJudge,
      verdictDismissed: (launch, conversationId) => dismissed.has(`${launch}:${conversationId}`),
      dismissVerdict: (launch, conversationId) => {
        dismissed.add(`${launch}:${conversationId}`);
        view.rerender(tree());
      },
      alerts: [],
      dismissAlert: vi.fn(),
    });
    const tree = () => (
      <DuoJudgeNoticeContext.Provider value={notices()}>
        {[sourceA, sourceB].map((conversationId) => (
          <div key={conversationId} data-testid={conversationId}>
            <StatusHarness>
              <DuoJudgeNoticeSlot conversationId={conversationId} conversationStatus="idle" />
            </StatusHarness>
          </div>
        ))}
      </DuoJudgeNoticeContext.Provider>
    );
    const view = render(tree());
    await screen.findAllByText("Verdict is in", { selector: ".status-title" });

    fireEvent.click(within(screen.getByTestId(sourceA)).getByRole("button", {
      name: "Read verdict",
    }));

    expect(openJudge).toHaveBeenCalledWith(judgeConversationId);
    expect(dismissed).toEqual(new Set([`${launchId}:${sourceA}`]));
    expect(screen.getByTestId(sourceA).querySelector(".status-item")).toBeNull();
    expect(within(screen.getByTestId(sourceB)).getByText("Verdict is in", { selector: ".status-title" })).toBeVisible();
  });

  it("loads the notice for its conversation from the Duo context", async () => {
    const retry = vi.fn(async () => undefined);
    const notices: DuoJudgeNotices = {
      comparisonForConversation: (conversationId) =>
        conversationId === judgeConversationId
          ? entry("judge", "failed", "The judge could not start.")
          : null,
      pendingAction: () => null,
      retry,
      cancel: vi.fn(async () => undefined),
      openJudge: vi.fn(),
      verdictDismissed: () => false,
      dismissVerdict: vi.fn(),
      alerts: [],
      dismissAlert: vi.fn(),
    };
    const { container } = render(
      <DuoJudgeNoticeContext.Provider value={notices}>
        <StatusHarness>
          <DuoJudgeNoticeSlot
            conversationId="11111111-1111-4111-8111-111111111111"
            conversationStatus="idle"
          />
          <DuoJudgeNoticeSlot
            conversationId={judgeConversationId}
            conversationStatus="idle"
          />
        </StatusHarness>
      </DuoJudgeNoticeContext.Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledWith(launchId);
    expect(container.querySelectorAll("[data-duo-judge-notice]")).toHaveLength(1);
  });

  describe("keeps keyboard focus after a notice action", () => {
    const sideConversationId = "11111111-1111-4111-8111-111111111111";

    function focusHarness(role: "judge" | "side") {
      const conversationId = role === "judge" ? judgeConversationId : sideConversationId;
      let current = entry(role, "failed", "The judge turn failed: provider exited.");
      let pending: "retry" | "cancel" | null = null;
      let dismissed = false;
      const notices = (): DuoJudgeNotices => ({
        comparisonForConversation: () => current,
        pendingAction: () => pending,
        retry: vi.fn(async () => undefined),
        cancel: vi.fn(async () => undefined),
        openJudge: vi.fn(),
        verdictDismissed: () => dismissed,
        dismissVerdict: () => {
          dismissed = true;
          view.rerender(tree());
        },
        alerts: [],
        dismissAlert: vi.fn(),
      });
      const tree = () => (
        <DuoJudgeNoticeContext.Provider value={notices()}>
          <ChatHarness>
            <DuoJudgeNoticeSlot conversationId={conversationId} conversationStatus="idle" />
          </ChatHarness>
        </DuoJudgeNoticeContext.Provider>
      );
      const view = render(tree());
      const update = (
        state: DuoComparisonState,
        nextPending: "retry" | "cancel" | null = null,
      ): void => {
        current = entry(role, state, state === "failed" ? "The judge turn failed: again." : null);
        pending = nextPending;
        view.rerender(tree());
      };
      const press = async (name: string, nextPending: "retry" | "cancel" | null = null): Promise<void> => {
        const button = await screen.findByRole("button", { name });
        button.focus();
        fireEvent.click(button);
        if (nextPending) {
          pending = nextPending;
          view.rerender(tree());
        }
      };
      return { press, update };
    }

    it("moves focus to the composer when Retry removes the judge chat's notice", async () => {
      const { press, update } = focusHarness("judge");
      await press("Retry", "retry");
      update("running");
      expect(queryStatusItem()).toBeNull();
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    });

    it("moves focus to Open judge when Retry starts the judge from a side chat", async () => {
      const { press, update } = focusHarness("side");
      await press("Retry", "retry");
      update("running");
      expect(screen.getByRole("button", { name: "Open judge" })).toHaveFocus();
    });

    it("returns focus to Retry when the judge fails again", async () => {
      const { press, update } = focusHarness("judge");
      await press("Retry", "retry");
      update("failed");
      expect(screen.getByRole("button", { name: "Retry" })).toHaveFocus();
    });

    it("moves focus to the composer when the verdict notice is dismissed", async () => {
      const { press, update } = focusHarness("side");
      update("completed");
      await press("Dismiss verdict notice");
      expect(queryStatusItem()).toBeNull();
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    });
  });

  it("renders nothing without a Duo context", () => {
    render(
      <StatusHarness>
        <DuoJudgeNoticeSlot
          conversationId={judgeConversationId}
          conversationStatus="idle"
        />
      </StatusHarness>,
    );
    expect(queryStatusItem()).toBeNull();
  });
});
