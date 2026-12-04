import { act, fireEvent, screen, within } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { loadThreadActions } from "../../src/renderer/src/components/sidebar/threadActionLoader";
import type { SidebarProps } from "../../src/renderer/src/components/sidebar/SidebarProps";
import { setWorkingShelfEnabled } from "../../src/renderer/src/components/sidebar/sidebarPreferences";
import {
  conversation,
  renderSidebar,
  runningRun,
  ScopedSidebar,
  SIDEBAR_WORK_SECTIONS_STORAGE_KEY,
  snapshot,
} from "./sidebar-work-fixtures";

beforeAll(async () => { await loadThreadActions(); });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(SIDEBAR_WORK_SECTIONS_STORAGE_KEY);
  setWorkingShelfEnabled(true);
});

describe("sidebar undo", () => {
  it("offers Undo in the footer after settling, reopening, snoozing or archiving", async () => {
    const row = conversation("row", "Undo me", new Date());
    const view = renderSidebar([row]);
    const notice = view.container.querySelector<HTMLElement>(".sidebar-footer .sidebar-undo-notice")!;
    expect(notice).toHaveAttribute("role", "status");
    expect(notice).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Settle Undo me" }));
    expect(view.props.onSettleConversation).toHaveBeenCalledWith(row);
    expect(notice).toHaveTextContent("Settled");
    const undo = within(notice).getByRole("button", { name: "Undo settled Undo me" });
    expect(undo).toHaveAttribute("aria-keyshortcuts", "Control+Z");
    fireEvent.click(undo);
    expect(view.props.onRestoreConversation).toHaveBeenCalledExactlyOnceWith(row);
    expect(notice).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Settle Undo me" }));
    const search = screen.getByRole("searchbox");
    fireEvent.keyDown(search, { key: "z", ctrlKey: true });
    expect(view.props.onRestoreConversation).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.props.onRestoreConversation).toHaveBeenCalledTimes(2);
    expect(notice).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Snooze Undo me" }));
    const choices = within(await screen.findByRole("menu", { name: "Snooze" })).getAllByRole("menuitem");
    fireEvent.click(choices[0]!);
    expect(view.onSnoozeConversation).toHaveBeenLastCalledWith(row, expect.any(String));
    expect(notice).toHaveTextContent("Snoozed");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.onSnoozeConversation).toHaveBeenLastCalledWith(row, null);

    fireEvent.contextMenu(screen.getByRole("button", { name: /^Undo me,/u }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive thread" }));
    expect(view.props.onArchiveConversation).toHaveBeenCalledWith(row);
    expect(notice).toHaveTextContent("Archived");
    fireEvent.click(within(notice).getByRole("button", { name: "Undo archived Undo me" }));
    expect(view.props.onUnarchiveConversation).toHaveBeenCalledExactlyOnceWith(row);
  });

  it("lets the Undo notice expire on its own", () => {
    vi.useFakeTimers();
    const row = conversation("row", "Expire me", new Date());
    const view = renderSidebar([row]);
    fireEvent.click(screen.getByRole("button", { name: "Settle Expire me" }));
    const notice = view.container.querySelector<HTMLElement>(".sidebar-undo-notice")!;
    expect(notice).toHaveTextContent("Settled");
    act(() => { vi.advanceTimersByTime(5_999); });
    expect(notice).toHaveTextContent("Settled");
    act(() => { vi.advanceTimersByTime(1); });
    expect(notice).toBeEmptyDOMElement();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.props.onRestoreConversation).not.toHaveBeenCalled();
  });

  it("holds the Undo notice while the pointer or focus is on it", () => {
    vi.useFakeTimers();
    const row = conversation("row", "Hold me", new Date());
    const view = renderSidebar([row]);
    fireEvent.click(screen.getByRole("button", { name: "Settle Hold me" }));
    const notice = view.container.querySelector<HTMLElement>(".sidebar-undo-notice")!;
    fireEvent.pointerEnter(notice);
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(notice).toHaveTextContent("Settled");
    const undo = within(notice).getByRole("button", { name: "Undo settled Hold me" });
    act(() => { undo.focus(); });
    fireEvent.pointerLeave(notice);
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(notice).toHaveTextContent("Settled");
    act(() => { undo.blur(); });
    act(() => { vi.advanceTimersByTime(5_999); });
    expect(notice).toHaveTextContent("Settled");
    act(() => { vi.advanceTimersByTime(1); });
    expect(notice).toBeEmptyDOMElement();
  });

  it("ignores the undo shortcut inside a terminal, an editable region or a modal dialog", () => {
    const row = conversation("row", "Guard me", new Date());
    const view = renderSidebar([row]);
    fireEvent.click(screen.getByRole("button", { name: "Settle Guard me" }));
    const host = document.createElement("div");
    host.innerHTML = '<div class="xterm"><textarea aria-label="Terminal input"></textarea><div class="xterm-screen" tabindex="0"></div></div><div contenteditable="true"><span>Rich text</span></div>';
    document.body.append(host);
    try {
      fireEvent.keyDown(host.querySelector(".xterm-screen")!, { key: "z", ctrlKey: true });
      fireEvent.keyDown(host.querySelector("[contenteditable] span")!, { key: "z", ctrlKey: true });
      expect(view.props.onRestoreConversation).not.toHaveBeenCalled();
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.innerHTML = '<button type="button">Inside</button>';
      host.append(dialog);
      fireEvent.keyDown(dialog.querySelector("button")!, { key: "z", ctrlKey: true });
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
      expect(view.props.onRestoreConversation).not.toHaveBeenCalled();
      dialog.remove();
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
      expect(view.props.onRestoreConversation).toHaveBeenCalledExactlyOnceWith(row);
    } finally {
      host.remove();
    }
  });

  it("disarms the undo when the sidebar is hidden or the view changes", () => {
    const row = conversation("row", "Leave me", new Date());
    const view = renderSidebar([row]);
    const rerender = (props: Partial<SidebarProps>) => view.rerender(
      <Profiler id="sidebar" onRender={() => undefined}>
        <ScopedSidebar snapshot={snapshot([row])} {...view.props} {...props} />
      </Profiler>,
    );
    const notice = view.container.querySelector<HTMLElement>(".sidebar-undo-notice")!;
    fireEvent.click(screen.getByRole("button", { name: "Settle Leave me" }));
    expect(notice).toHaveTextContent("Settled");
    rerender({ concealed: true });
    expect(notice).toBeEmptyDOMElement();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.props.onRestoreConversation).not.toHaveBeenCalled();

    rerender({ concealed: false });
    fireEvent.click(screen.getByRole("button", { name: "Settle Leave me" }));
    expect(notice).toHaveTextContent("Settled");
    rerender({ view: "settings" });
    expect(notice).toBeEmptyDOMElement();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.props.onRestoreConversation).not.toHaveBeenCalled();
  });

  it("drops the undo once the chat changes again after the action landed", () => {
    const row = conversation("row", "Changed chat", new Date());
    const view = renderSidebar([row]);
    fireEvent.click(screen.getByRole("button", { name: "Settle Changed chat" }));
    const notice = view.container.querySelector<HTMLElement>(".sidebar-undo-notice")!;
    const settledAt = new Date().toISOString();
    view.rerenderSnapshot(snapshot([{ ...row, settledAt }]));
    expect(notice).toHaveTextContent("Settled");
    view.rerenderSnapshot(snapshot([{ ...row, settledAt: null }]));
    expect(notice).toBeEmptyDOMElement();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(view.props.onRestoreConversation).not.toHaveBeenCalled();
  });

  it("moves focus to the restored row after Undo", () => {
    const row = conversation("row", "Focus me", new Date());
    const other = conversation("other", "Other chat", new Date(Date.now() - 60_000));
    const view = renderSidebar([row, other]);
    fireEvent.click(screen.getByRole("button", { name: "Settle Focus me" }));
    const undo = within(view.container.querySelector<HTMLElement>(".sidebar-undo-notice")!)
      .getByRole("button", { name: "Undo settled Focus me" });
    undo.focus();
    fireEvent.click(undo);
    expect(view.props.onRestoreConversation).toHaveBeenCalledExactlyOnceWith(row);
    expect(screen.getByRole("button", { name: /^Focus me,/u })).toHaveFocus();
  });

  it("restores the expanded Working shelf after the sidebar remounts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 11, 12));
    const open = conversation("open-run", "Open running chat", new Date(2026, 7, 11, 11), { status: "running" });
    const background = conversation("bg-run", "Background running chat", new Date(2026, 7, 11, 10), { status: "running" });
    const runs = [runningRun(open), runningRun(background)];
    const first = renderSidebar([open, background], vi.fn(), runs);
    fireEvent.click(screen.getByRole("button", { name: "Working 2" }));
    expect(screen.getByRole("button", { name: "Working 2" })).toHaveAttribute("aria-expanded", "true");
    first.unmount();
    renderSidebar([open, background], vi.fn(), runs);
    expect(screen.getByRole("button", { name: "Working 2" })).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByRole("list", { name: "Working" })).getByText("Background running chat")).toBeInTheDocument();
  });
});
