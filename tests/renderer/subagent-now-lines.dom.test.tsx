import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DelegatedAgentOpenerProvider } from "../../src/renderer/src/components/orchestration/delegated-agent-opener";
import type { DelegationCommandRunner } from "../../src/renderer/src/components/orchestration/delegation-model";
import { DelegationSurfaceProvider } from "../../src/renderer/src/components/orchestration/delegation-surface";
import { SubagentNowLines } from "../../src/renderer/src/components/orchestration/SubagentNowLines";
import type { OpenDelegatedAgent } from "../../src/renderer/src/components/orchestration/delegated-agents-contract";
import type { ConversationDelegation, DelegatedTaskSummary } from "../../src/shared/orchestration-delegation";
import { PARENT_ID, childId, finished, resultEvent, summary, taskId } from "./delegation-fixtures";

afterEach(cleanup);

type Task = DelegatedTaskSummary;

function delegation(tasks: Task[]): ConversationDelegation {
  return { asParent: { tasks, totalTasks: tasks.length, mailbox: null }, asChild: null } as ConversationDelegation;
}

function lines(tasks: Task[], {
  parentWorking = false,
  parentAwaitingUser = false,
  run,
  openAgent = null,
}: {
  parentWorking?: boolean;
  parentAwaitingUser?: boolean;
  run?: DelegationCommandRunner;
  openAgent?: OpenDelegatedAgent | null;
} = {}) {
  return render(
    <DelegatedAgentOpenerProvider value={openAgent}>
      <DelegationSurfaceProvider conversationId={PARENT_ID} delegation={delegation(tasks)} conversations={undefined}
        run={run} openConversation={undefined}>
        <SubagentNowLines parentWorking={parentWorking} parentAwaitingUser={parentAwaitingUser} />
      </DelegationSurfaceProvider>
    </DelegatedAgentOpenerProvider>,
  );
}

function workLine(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-subagent-now-line="work"]')!;
}

describe("subagent lines at the end of the timeline", () => {
  it("says nothing while the parent turn is still working or when no subagent runs", () => {
    const view = lines([summary(1), summary(2)], { parentWorking: true });
    expect(view.container.querySelector("[data-subagent-now]")).toBeNull();
    view.unmount();
    lines([finished(1)]);
    expect(document.querySelector("[data-subagent-now]")).toBeNull();
  });

  it("names the running subagents after the turn ends and stops every one of them", async () => {
    const run = vi.fn<DelegationCommandRunner>().mockResolvedValue(resultEvent({ kind: "delegation.task.cancel" }));
    lines([
      summary(1, { title: "Check CPU model", createdAt: "2030-01-01T00:00:01.000Z" }),
      summary(2, { title: "Check memory", createdAt: "2030-01-01T00:00:02.000Z" }),
      finished(3, { title: "Check disks" }),
    ], { run });
    const line = workLine();
    expect(line).toHaveTextContent(/^Waiting on 2 subagents Check CPU model, Check memory/u);
    expect(line.querySelector(".subagent-now-elapsed")).toBeNull();
    fireEvent.click(within(line).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls.map(([key, command]) => [key, command])).toEqual([
      [`delegation.task.cancel:${taskId(1)}`, { type: "delegation.task.cancel", payload: { taskId: taskId(1) } }],
      [`delegation.task.cancel:${taskId(2)}`, { type: "delegation.task.cancel", payload: { taskId: taskId(2) } }],
    ]);
    await waitFor(() => expect(within(workLine()).getByRole("button", { name: "Stop" })).toBeEnabled());
  });

  it("names one running subagent with a timer", () => {
    lines([summary(1, { title: "Check CPU model" })]);
    const line = workLine();
    expect(line.querySelector(".subagent-now-copy")).toHaveTextContent(/^Waiting · Check CPU model$/u);
    expect(line.querySelector(".subagent-now-elapsed")).not.toBeNull();
  });

  it("keeps a refused stop on screen after a later stop succeeds", async () => {
    const run = vi.fn<DelegationCommandRunner>()
      .mockRejectedValueOnce(new Error("refused"))
      .mockResolvedValueOnce(resultEvent({ kind: "delegation.task.cancel" }));
    lines([summary(1, { title: "Check CPU model" }), summary(2, { title: "Check memory" })], { run });
    fireEvent.click(within(workLine()).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent("Inertia could not stop the subagent.");
  });

  it("opens Details as the Background work dialog and opens a subagent from it", () => {
    const openAgent = vi.fn<OpenDelegatedAgent>();
    lines([
      summary(1, { title: "Check CPU model" }),
      summary(2, { title: "Check memory", needsAction: { kind: "approval", turnId: "turn-a" } }),
    ], { openAgent });
    const details = within(workLine()).getByRole("button", { name: "Details" });
    expect(details).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(details);
    const dialog = screen.getByRole("dialog", { name: "Background work" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("button", { name: "Close background work" })).toHaveFocus();
    const sections = within(dialog).getAllByRole("region");
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual(["Check CPU model", "Check memory"]);
    expect(within(sections[1]!).getByText(/^Needs approval/u)).toHaveAttribute("data-needs-action", "approval");
    expect(within(sections[0]!).getByText(/^Running/u)).not.toHaveAttribute("data-needs-action");
    fireEvent.click(within(sections[1]!).getByRole("button", { name: "Open subagent" }));
    expect(openAgent).toHaveBeenLastCalledWith(childId(2), "panel");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(details);
    fireEvent.click(within(screen.getByRole("region", { name: "Check CPU model" })).getByRole("button", { name: "Open subagent" }), { ctrlKey: true });
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "main");
    details.focus();
    fireEvent.click(details);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(details).toHaveFocus();
  });

  it("closes Background work when the last subagent finishes and keeps it closed for the next one", () => {
    const view = lines([summary(1, { title: "Check CPU model" })]);
    fireEvent.click(within(workLine()).getByRole("button", { name: "Details" }));
    expect(screen.getByRole("dialog", { name: "Background work" })).toBeInTheDocument();
    const rerender = (tasks: Task[]) => view.rerender(
      <DelegatedAgentOpenerProvider value={null}>
        <DelegationSurfaceProvider conversationId={PARENT_ID} delegation={delegation(tasks)} conversations={undefined}
          run={undefined} openConversation={undefined}>
          <SubagentNowLines parentWorking={false} parentAwaitingUser={false} />
        </DelegationSurfaceProvider>
      </DelegatedAgentOpenerProvider>,
    );
    rerender([finished(1, { title: "Check CPU model" })]);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender([finished(1, { title: "Check CPU model" }), summary(2, { title: "Check memory" })]);
    expect(workLine()).toHaveTextContent(/^Waiting · Check memory/u);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open subagent" })).toBeNull();
  });

  it("disables Stop without a command runner", () => {
    lines([summary(1)]);
    expect(within(workLine()).getByRole("button", { name: "Stop" })).toBeDisabled();
  });

  it("asks for the user when a subagent waits on a question or an approval", () => {
    const openAgent = vi.fn<OpenDelegatedAgent>();
    const view = lines([
      summary(1, { title: "Check CPU model", needsAction: { kind: "question", turnId: "turn-q" } }),
      summary(2, { title: "Check memory" }),
    ], { openAgent, parentWorking: true });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("data-subagent-now-line", "attention");
    expect(alert).toHaveTextContent(/^Subagent needs input Check CPU model/u);
    fireEvent.click(within(alert).getByRole("button", { name: "Open question" }));
    expect(openAgent).toHaveBeenLastCalledWith(childId(1), "panel");
    expect(workLine()).toBeNull();
    view.unmount();
    const approval = lines([summary(1, { title: "Check CPU model", needsAction: { kind: "approval", turnId: "turn-a" } })], { openAgent });
    expect(screen.getByRole("alert")).toHaveTextContent(/^Subagent needs approval Check CPU model/u);
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Open approval" })).toBeVisible();
    expect(workLine()).toHaveTextContent(/^Waiting · Check CPU model/u);
    approval.unmount();
    lines([
      summary(1, { title: "Check CPU model", needsAction: { kind: "approval", turnId: "turn-a" } }),
      summary(2, { title: "Check memory", needsAction: { kind: "question", turnId: "turn-q" } }),
    ], { openAgent });
    expect(screen.getByRole("alert")).toHaveTextContent(/^2 subagents need you Check CPU model, Check memory/u);
  });

  it("leaves the waiting line out while the parent itself waits on the user", () => {
    lines([summary(1, { needsAction: { kind: "question", turnId: "turn-q" } })], { parentWorking: true, parentAwaitingUser: true });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("styles the lines with tokens only", () => {
    const css = readFileSync(join(process.cwd(), "src/renderer/src/components/orchestration/subagent-now-lines.css"), "utf8");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/iu);
    expect(css).not.toMatch(/border-radius:\s*\d/u);
    expect(css).toMatch(/\.subagent-now-icon\.is-info \{\s*color: var\(--status-working\);/u);
    expect(css).toMatch(/\.subagent-now-detail \{[^}]*color: color-mix\(in srgb, var\(--text-muted\) 60%, transparent\);/u);
  });
});
