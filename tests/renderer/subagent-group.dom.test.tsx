import { readFileSync } from "node:fs";

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BackgroundTasksSurface } from "../../src/renderer/src/components/BackgroundTasksSurface";
import { SubagentGroup } from "../../src/renderer/src/components/response-timeline/SubagentGroup";
import { publishTurnSubagents } from "../../src/renderer/src/components/response-timeline/subagent-trace-store";
import {
  requestBackgroundTaskReveal,
  takeBackgroundTaskReveal,
} from "../../src/renderer/src/utils/backgroundTaskReveal";
import { declarationsFor, parseCssRules } from "./css-rules";
import { taskTrace, taskTurn } from "./background-task-fixtures";

const css = readFileSync("src/renderer/src/components/response-timeline/SubagentGroup.css", "utf8")
  .replace(/\r\n?/gu, "\n");
const rules = parseCssRules(css);
const line = { conversationId: "conversation-1", turnId: "turn-1" };
const NOW = Date.parse("2030-01-01T00:01:00.000Z");

const mixed = [
  taskTrace({ id: "a", providerId: "codex", providerName: "Sidebar", progress: "Reading the sidebar rows" }),
  taskTrace({ id: "b", providerName: "Composer", status: "completed", result: "Composer findings ready.", durationMs: 40_000 }),
  taskTrace({ id: "c", providerName: null, providerRole: "general_purpose", status: "completed", result: null, durationMs: 20_000 }),
];

const settled = [
  taskTrace({ id: "done", providerName: "Contract reader", status: "completed", result: "Contracts hold.", durationMs: 30_000 }),
  taskTrace({ id: "broken", providerName: "Migration verifier", status: "failed", result: "The migration check stopped early.", createdAt: "2030-01-01T00:00:05.000Z", updatedAt: "2030-01-01T00:00:50.000Z" }),
];

function groupButton(): HTMLElement {
  return screen.getByRole("button", { name: /^\d+ subagents?, /u });
}

afterEach(() => {
  takeBackgroundTaskReveal("conversation-1");
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("subagent group row", () => {
  it("renders nothing for a turn without subagents", () => {
    const view = render(<SubagentGroup {...line} subagents={[]} onOpenSurface={vi.fn()} />);
    expect(view.container).toBeEmptyDOMElement();
  });

  it("says how many subagents there are and their states in words, with the working count in its colour", () => {
    render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />);
    const button = screen.getByRole("button", { name: "3 subagents, 1 working · 2 done" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button.querySelector(".subagent-group-title")).toHaveTextContent(/^3 subagents$/u);
    const status = button.querySelector(".subagent-group-status")!;
    expect(status).toHaveTextContent(/^1 working · 2 done$/u);
    expect(status).toHaveAttribute("data-tone", "working");
    expect(declarationsFor(rules, '.subagent-group-status[data-tone="working"]').get("color")).toBe("var(--status-working)");
    expect(declarationsFor(rules, ".subagent-group-title").get("font-weight")).toBe("600");
    expect(declarationsFor(rules, ".subagent-group-title").get("font-size")).toBe("var(--text-xs)");
    expect(declarationsFor(rules, ".subagent-group-status").get("font-size")).toBe("var(--subagent-text-3xs)");
    expect(declarationsFor(rules, ".subagent-group-agent-detail").get("font-size")).toBe("var(--subagent-text-2xs)");
  });

  it("names failures in words and in the failed colour", () => {
    render(<SubagentGroup {...line} subagents={[...mixed, taskTrace({ id: "d", status: "failed" })]} onOpenSurface={vi.fn()} />);
    const button = screen.getByRole("button", { name: "4 subagents, 1 working · 2 done · 1 failed" });
    expect(button.querySelector(".subagent-group-status")).toHaveAttribute("data-tone", "working");
    expect(declarationsFor(rules, '.subagent-group-status[data-tone="failed"]').get("color")).toBe("var(--status-failed)");
    const view = render(<SubagentGroup {...line} turnId="turn-2" subagents={[...settled]} onOpenSurface={vi.fn()} />);
    const settledStatus = view.container.querySelector(".subagent-group-status")!;
    expect(settledStatus).toHaveTextContent(/^1 done · 1 failed$/u);
    expect(settledStatus).toHaveAttribute("data-tone", "failed");
  });

  it("says an unknown outcome needs review, in its own word and the failed colour", async () => {
    const user = userEvent.setup();
    render(<SubagentGroup {...line} subagents={[
      taskTrace({ id: "done", providerName: "Reader", status: "completed" }),
      taskTrace({ id: "unknown", providerName: "Checker", status: "unknown", isLive: false }),
    ]} onOpenSurface={vi.fn()} />);
    const button = screen.getByRole("button", { name: "2 subagents, 1 done · 1 needs review" });
    expect(button.querySelector(".subagent-group-status")).toHaveAttribute("data-tone", "failed");
    expect(button.closest(".subagent-group")).toHaveClass("is-idle");
    await user.click(button);
    const row = screen.getByRole("button", { name: "Open Checker in Background tasks, Needs review" });
    expect(row).toHaveAttribute("data-subagent-tone", "review");
    expect(declarationsFor(rules, '[data-subagent-tone="review"]').get("--subagent-tone")).toBe("var(--status-failed)");
  });

  it("counts a cloud agent still running after its turn as working, not for review", async () => {
    const user = userEvent.setup();
    render(<SubagentGroup {...line} subagents={[
      taskTrace({ id: "done", providerName: "Reader", status: "completed" }),
      taskTrace({ id: "cloud", providerName: "Builder", status: "unknown", isLive: false, taskKind: "remote" }),
    ]} onOpenSurface={vi.fn()} />);
    const button = screen.getByRole("button", { name: "2 subagents, 1 working · 1 done" });
    expect(button.querySelector(".subagent-group-status")).toHaveAttribute("data-tone", "working");
    expect(button.closest(".subagent-group")).not.toHaveClass("is-idle");
    await user.click(button);
    const row = screen.getByRole("button", { name: "Open Builder in Background tasks, Running in the cloud" });
    expect(row).toHaveAttribute("data-subagent-tone", "remote");
    expect(declarationsFor(rules, '[data-subagent-tone="remote"]').get("--subagent-tone")).toBe("var(--status-working)");
  });

  it("counts waiting and queued agents as working, as T3 does, and names them in their own words", async () => {
    const user = userEvent.setup();
    render(<SubagentGroup {...line} subagents={[
      taskTrace({ id: "w", providerName: "Waiter", status: "waiting" }),
      taskTrace({ id: "q", providerName: "Queuer", status: "queued" }),
      taskTrace({ id: "d", providerName: "Doer", status: "completed", durationMs: 4_000 }),
    ]} onOpenSurface={vi.fn()} />);
    const button = screen.getByRole("button", { name: "3 subagents, 2 working · 1 done" });
    const group = button.closest(".subagent-group")!;
    expect(group).toHaveAttribute("data-subagent-group", "live");
    expect(group).not.toHaveClass("is-idle");
    await user.click(button);
    expect(screen.getByRole("button", { name: "Open Waiter in Background tasks, Waiting" }))
      .toHaveAttribute("data-subagent-tone", "waiting");
    expect(screen.getByRole("button", { name: "Open Queuer in Background tasks, Queued" }))
      .toHaveAttribute("data-subagent-tone", "queued");

  });

  it("does not keep the group timer running for an agent that is only waiting", () => {
    vi.useFakeTimers({ now: NOW + 600_000 });
    const view = render(<SubagentGroup {...line} subagents={[
      taskTrace({ id: "w", status: "waiting", createdAt: "2030-01-01T00:00:00.000Z", updatedAt: "2030-01-01T00:00:20.000Z" }),
      taskTrace({ id: "d", status: "completed", createdAt: "2030-01-01T00:00:00.000Z", durationMs: 10_000 }),
    ]} onOpenSurface={vi.fn()} />);
    const elapsed = view.container.querySelector(".subagent-group-elapsed")!;
    expect(elapsed).toHaveTextContent(/^20s$/u);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(elapsed).toHaveTextContent(/^20s$/u);
  });

  it("stacks up to three provider avatars in reading order, each over the one before, and counts the rest in a disc", () => {
    const traces = Array.from({ length: 5 }, (_, index) => taskTrace({
      id: `t${index}`,
      providerId: index === 0 ? "codex" : "claude",
      status: "completed",
    }));
    render(<SubagentGroup {...line} subagents={traces} onOpenSurface={vi.fn()} />);
    const avatars = groupButton().querySelector(".subagent-group-avatars")!;
    expect(avatars).toHaveAttribute("aria-hidden", "true");
    const discs = [...avatars.children];
    expect(discs).toHaveLength(4);
    expect(discs[0]!.querySelector("[data-provider-id]")).toHaveAttribute("data-provider-id", "codex");
    expect(discs[3]).toHaveClass("is-overflow");
    expect(discs[3]).toHaveTextContent(/^\+2$/u);
    expect(rules.some((rule) => rule.selectors.some((selector) => selector.includes(".subagent-group-avatars")) && rule.declarations.has("z-index"))).toBe(false);
    expect(declarationsFor(rules, ".subagent-group-avatars > .subagent-avatar + .subagent-avatar").get("margin-left")).toBe("-6px");
    const avatar = declarationsFor(rules, ".subagent-avatar");
    expect(avatar.get("width")).toBe("var(--subagent-avatar-size)");
    expect(declarationsFor(rules, ".subagent-group").get("--subagent-avatar-size")).toBe("24px");
    expect(avatar.get("background")).toBe("var(--surface-muted)");
    // The cut-out ring follows the surface behind the avatar: the transcript, the open panel or a hovered row.
    expect(avatar.get("box-shadow")).toBe("0 0 0 2px var(--subagent-ring)");
    expect(declarationsFor(rules, ".subagent-group").get("--subagent-ring")).toBe("var(--bg)");
    expect(declarationsFor(rules, ".subagent-group-panel").get("--subagent-ring")).toBe("var(--subagent-panel-surface)");
    expect(avatar.get("border-radius")).toBe("50%");
  });

  it("shows no overflow disc for three or fewer subagents", () => {
    render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />);
    expect(groupButton().querySelectorAll(".subagent-avatar")).toHaveLength(3);
    expect(groupButton().querySelector(".is-overflow")).toBeNull();
  });

  it("writes the live group elapsed to the DOM each second without re-rendering React", () => {
    vi.useFakeTimers({ now: NOW });
    const renders = vi.fn();
    const view = render(
      <Profiler id="group" onRender={renders}>
        <SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />
      </Profiler>,
    );
    const elapsed = view.container.querySelector(".subagent-group-elapsed")!;
    expect(elapsed).toHaveTextContent("1m");
    const committed = renders.mock.calls.length;
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(elapsed).toHaveTextContent("1m 5s");
    expect(renders).toHaveBeenCalledTimes(committed);
    expect(declarationsFor(rules, ".subagent-group-elapsed").get("font-variant-numeric")).toBe("tabular-nums");
  });

  it("freezes a settled group's elapsed from the first start to the last end", () => {
    vi.useFakeTimers({ now: NOW + 600_000 });
    const view = render(<SubagentGroup {...line} subagents={settled} onOpenSurface={vi.fn()} />);
    const elapsed = view.container.querySelector(".subagent-group-elapsed")!;
    expect(elapsed).toHaveTextContent(/^50s$/u);
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(elapsed).toHaveTextContent(/^50s$/u);
  });

  it("dims a collapsed group once no agent is working, and restores it on hover, focus, touch or when open", async () => {
    const user = userEvent.setup();
    const allDone = [settled[0]!, taskTrace({ id: "done-2", providerName: "Docs checker", status: "completed", durationMs: 10_000 })];
    const view = render(<SubagentGroup {...line} subagents={settled} onOpenSurface={vi.fn()} />);
    expect(view.container.querySelector(".subagent-group")).toHaveClass("is-idle");
    for (const other of [taskTrace({ id: "o", status: "cancelled" }), taskTrace({ id: "o", status: "unknown", isLive: false })]) {
      view.rerender(<SubagentGroup {...line} subagents={[settled[0]!, other]} onOpenSurface={vi.fn()} />);
      expect(view.container.querySelector(".subagent-group"), other.status).toHaveClass("is-idle");
    }
    for (const other of [taskTrace({ id: "o", status: "waiting" }), taskTrace({ id: "o", status: "queued" })]) {
      view.rerender(<SubagentGroup {...line} subagents={[settled[0]!, other]} onOpenSurface={vi.fn()} />);
      expect(view.container.querySelector(".subagent-group"), other.status).not.toHaveClass("is-idle");
    }
    view.rerender(<SubagentGroup {...line} subagents={allDone} onOpenSurface={vi.fn()} />);
    const group = view.container.querySelector(".subagent-group")!;
    expect(group).toHaveClass("is-idle");
    expect(group).toHaveAttribute("data-subagent-group", "settled");
    const dimmed = '.subagent-group.is-idle > .subagent-group-row[aria-expanded="false"]';
    expect(declarationsFor(rules, dimmed).get("opacity")).toBe("0.55");
    expect(declarationsFor(rules, dimmed).get("color")).toBe("var(--text-muted)");
    expect(declarationsFor(rules, `${dimmed}:is(:hover, :focus-visible)`).get("opacity")).toBe("1");
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.subagent-group\.is-idle > \.subagent-group-row\[aria-expanded="false"\] \{\s*opacity: 1;/u);
    await user.click(groupButton());
    expect(groupButton()).toHaveAttribute("aria-expanded", "true");
    view.rerender(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />);
    expect(view.container.querySelector(".subagent-group")).not.toHaveClass("is-idle");
    expect(view.container.querySelector(".subagent-group")).toHaveAttribute("data-subagent-group", "live");
  });

  it("expands and collapses its panel by mouse, wired to the row, and keeps the choice per turn", async () => {
    const user = userEvent.setup();
    const onBeforeToggle = vi.fn();
    const onAfterToggle = vi.fn();
    const view = render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} onBeforeToggle={onBeforeToggle} onAfterToggle={onAfterToggle} />);
    const button = groupButton();
    const panel = document.getElementById(button.getAttribute("aria-controls")!)!;
    expect(panel).toHaveClass("subagent-group-panel");
    expect(panel).not.toBeVisible();
    expect(within(panel).queryByRole("list")).toBeNull();
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(panel).toBeVisible();
    expect(within(panel).getAllByRole("listitem")).toHaveLength(3);
    expect(onBeforeToggle).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(onAfterToggle).toHaveBeenCalledOnce());
    view.unmount();
    render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />);
    expect(groupButton()).toHaveAttribute("aria-expanded", "true");
    await user.click(groupButton());
    expect(groupButton()).toHaveAttribute("aria-expanded", "false");
    expect(declarationsFor(rules, '.subagent-group-row[aria-expanded="true"] .subagent-group-chevron').get("transform")).toBe("rotate(180deg)");
    expect(declarationsFor(rules, ".subagent-group-chevron").get("transition")).toBe("transform var(--dur) var(--ease)");
  });

  it("toggles from the keyboard and reaches each agent row as a button", async () => {
    const user = userEvent.setup();
    render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />);
    groupButton().focus();
    await user.keyboard("{Enter}");
    expect(groupButton()).toHaveAttribute("aria-expanded", "true");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open Sidebar in Background tasks, Running" }));
    await user.tab({ shift: true });
    await user.keyboard(" ");
    expect(groupButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("lists each agent with its avatar, status dot and word, name, one-line detail and elapsed", async () => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<SubagentGroup {...line} subagents={[...mixed, taskTrace({ id: "d", providerName: "Diff", status: "failed", result: "Exited with code 1." })]} onOpenSurface={vi.fn()} />);
    await user.click(groupButton());
    const sidebar = screen.getByRole("button", { name: "Open Sidebar in Background tasks, Running" });
    expect(sidebar).toHaveAttribute("data-subagent-tone", "working");
    expect(sidebar).toHaveAccessibleDescription("Reading the sidebar rows");
    expect(sidebar.querySelector(".subagent-avatar-dot")).toHaveAttribute("aria-hidden", "true");
    expect(sidebar.querySelector(".visually-hidden")).toHaveTextContent(/^Running$/u);
    expect(sidebar.querySelector(".subagent-group-agent-name")).toHaveTextContent(/^Sidebar$/u);
    expect(sidebar.querySelector(".subagent-group-agent-status")).toHaveTextContent(/^Running$/u);
    expect(sidebar.querySelector(".subagent-elapsed")).toHaveTextContent(/^1m$/u);
    const composer = screen.getByRole("button", { name: "Open Composer in Background tasks, Completed" });
    expect(composer).toHaveAttribute("data-subagent-tone", "done");
    expect(composer).toHaveAccessibleDescription("Composer findings ready.");
    expect(composer.querySelector(".subagent-group-agent-status")).toBeNull();
    expect(composer.querySelector(".subagent-elapsed")).toHaveTextContent(/^40s$/u);
    const role = screen.getByRole("button", { name: "Open General purpose in Background tasks, Completed" });
    expect(role).toHaveAccessibleDescription("Completed");
    const diff = screen.getByRole("button", { name: "Open Diff in Background tasks, Failed" });
    expect(diff).toHaveAttribute("data-subagent-tone", "failed");
    expect(diff).toHaveAccessibleDescription("Exited with code 1.");
    expect(diff.querySelector(".subagent-group-agent-detail")).toHaveAttribute("data-failed");
    expect(diff.querySelector(".subagent-group-agent-status")).toHaveTextContent(/^Failed$/u);
    expect(diff.querySelector(".visually-hidden")).toHaveTextContent(/^Failed$/u);
    expect(diff.querySelector(".subagent-group-agent-chevron")).not.toBeNull();
    expect(declarationsFor(rules, ":is(.subagent-group-agent-detail, .subagent-group-agent-status)[data-failed]").get("color")).toBe("var(--status-failed)");
    expect(declarationsFor(rules, '[data-subagent-tone="done"]').get("--subagent-tone")).toBe("var(--status-completed)");
    expect(declarationsFor(rules, '[data-subagent-tone="failed"]').get("--subagent-tone")).toBe("var(--status-failed)");
    expect(declarationsFor(rules, ".subagent-avatar-dot").get("width")).toBe("8px");
    expect(declarationsFor(rules, ".subagent-group-agent").get("padding")).toBe("6px 8px");
    expect(declarationsFor(rules, ".subagent-group-agent").get("border-radius")).toBe("var(--radius-xs)");
    const panel = declarationsFor(rules, ".subagent-group-panel");
    expect(panel.get("border")).toBe("1px solid color-mix(in srgb, var(--line) 60%, transparent)");
    expect(panel.get("border-radius")).toBe("var(--radius-sm)");
  });

  it("opens the agent's card in Background tasks with its trace id", async () => {
    const user = userEvent.setup();
    const onOpenSurface = vi.fn();
    render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={onOpenSurface} />);
    await user.click(groupButton());
    await user.click(screen.getByRole("button", { name: "Open Composer in Background tasks, Completed" }));
    expect(onOpenSurface).toHaveBeenCalledWith("agents");
    expect(takeBackgroundTaskReveal("conversation-1")).toEqual({ ...line, traceId: "b" });
  });

  it("keeps a called custom agent out of the open group while live updates arrive", () => {
    const turn = { conversationId: "conversation-1", turnId: "turn-custom-call" };
    const helper = taskTrace({ id: "helper", turnId: turn.turnId, providerName: "Helper", progress: "Reading" });
    const called = taskTrace({
      id: "called",
      turnId: turn.turnId,
      providerName: "Reviewer",
      customAgentId: "00000000-0000-4000-8000-000000000001",
    });
    let published = new Map([[turn.turnId, [helper, called]]]);
    publishTurnSubagents(published, new Map());
    try {
      const view = render(<SubagentGroup {...turn} subagents={[helper]} onOpenSurface={vi.fn()} />);
      expect(screen.queryByRole("button", { name: /^\d+ subagents?, /u })).toBeNull();
      expect(view.container.querySelectorAll(".subagent-group-agent")).toHaveLength(1);
      expect(screen.queryByText("Reviewer")).toBeNull();
      const updated = { ...helper, progress: "Writing the report", sequence: 2, updatedAt: "2030-01-01T00:00:40.000Z" };
      const next = new Map([[turn.turnId, [updated, called]]]);
      act(() => publishTurnSubagents(next, published));
      published = next;
      expect(screen.getByText("Writing the report")).toBeVisible();
      expect(view.container.querySelectorAll(".subagent-group-agent")).toHaveLength(1);
    } finally {
      act(() => publishTurnSubagents(new Map(), published));
    }
  });

  it("lists agents as plain rows when nothing can open the panel", async () => {
    const user = userEvent.setup();
    render(<SubagentGroup {...line} subagents={settled} />);
    await user.click(groupButton());
    const list = screen.getByRole("list", { name: "Subagents" });
    expect(within(list).queryByRole("button")).toBeNull();
    expect(within(list).getByText("Migration verifier")).toBeVisible();
    expect(within(list).getAllByText("Failed").map((node) => node.className)).toEqual(["visually-hidden", "subagent-group-agent-status"]);
    expect(list.querySelector(".subagent-group-agent-chevron")).toBeNull();
  });

  it("opens the finished card's transcript in the panel, scrolls to it and focuses it", async () => {
    const user = userEvent.setup();
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    const traces = [
      taskTrace({ id: "other", turnId: "turn-0", providerName: "Earlier helper", status: "completed" }),
      ...settled,
    ];
    render(
      <>
        <SubagentGroup {...line} subagents={settled} onOpenSurface={vi.fn()} />
        <BackgroundTasksSurface
          runtimeStatus="online"
          subagents={traces}
          turns={[taskTurn({ id: "turn-0", status: "completed" }), taskTurn({ status: "completed" })]}
          runs={[]}
          conversationId="conversation-1"
          now={NOW}
        />
      </>,
    );
    const finished = screen.getByRole("button", { name: /^Finished 3/u });
    expect(finished).toHaveAttribute("aria-expanded", "false");
    await user.click(groupButton());
    await user.click(screen.getByRole("button", { name: "Open Migration verifier in Background tasks, Failed" }));
    expect(finished).toHaveAttribute("aria-expanded", "true");
    const toggle = screen.getByRole("button", { name: "View transcript for Migration verifier" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(toggle);
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toHaveAttribute("data-focus-row", "agent:broken");
    expect(screen.getByRole("button", { name: "View transcript for Contract reader" })).toHaveAttribute("aria-expanded", "false");
  });

  it("reveals an agent requested before the panel mounted, once", async () => {
    const user = userEvent.setup();
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    render(<SubagentGroup {...line} subagents={settled} onOpenSurface={vi.fn()} />);
    await user.click(groupButton());
    const row = screen.getByRole("button", { name: "Open Contract reader in Background tasks, Completed" });
    await user.click(row);
    const props = {
      runtimeStatus: "online" as const,
      subagents: settled,
      turns: [taskTurn({ status: "completed" })],
      runs: [],
      conversationId: "conversation-1",
      now: NOW,
    };
    const first = render(<BackgroundTasksSurface {...props} />);
    expect(screen.getByRole("button", { name: "View transcript for Contract reader" })).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "View transcript for Contract reader" }));
    first.unmount();
    render(<BackgroundTasksSurface {...props} />);
    expect(screen.getByRole("button", { name: /^Finished 2/u })).toHaveAttribute("aria-expanded", "false");
  });

  it("leaves focus where the person moved it while the panel was opening", () => {
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    const elsewhere = document.createElement("input");
    elsewhere.setAttribute("aria-label", "Elsewhere");
    document.body.append(elsewhere);
    elsewhere.focus();
    requestBackgroundTaskReveal({ ...line, traceId: "done" });
    render(
      <BackgroundTasksSurface
        runtimeStatus="online"
        subagents={settled}
        turns={[taskTurn({ status: "completed" })]}
        runs={[]}
        conversationId="conversation-1"
        now={NOW}
      />,
    );
    expect(screen.getByRole("button", { name: "View transcript for Contract reader" })).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(elsewhere);
  });

  it("turns off its transitions for reduced motion", () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{\s*\.subagent-group-row,\s*\.subagent-group-chevron,\s*button\.subagent-group-agent,\s*\.subagent-group-agent-chevron \{\s*transition: none;/u;
    expect(css).toMatch(reduced);
    expect(css).not.toMatch(/\b\d+(?:\.\d+)?m?s\b/u);
  });

  it("draws a single subagent as a plain member row, not a 1 subagent group", () => {
    const view = render(<SubagentGroup {...line} subagents={[mixed[0]!]} onOpenSurface={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /^1 subagent/u })).toBeNull();
    const row = screen.getByRole("button", { name: "Open Sidebar in Background tasks, Running" });
    expect(row.closest(".subagent-group")).toHaveClass("is-single");
    expect(view.container.querySelector(".subagent-group-panel")).toBeNull();
  });

  it("says how many running subagents a live turn waits on, under the group", () => {
    render(<SubagentGroup {...line} subagents={mixed} waitingOn={1} onOpenSurface={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Waiting on a subagent$/u);
    const view = render(<SubagentGroup {...line} turnId="turn-3" subagents={mixed} waitingOn={2} onOpenSurface={vi.fn()} />);
    expect(view.container.querySelector(".subagent-group-waiting")).toHaveTextContent(/^Waiting on 2 subagents$/u);
  });

  it("shows the agent's card on hover after a short delay", async () => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<SubagentGroup {...line} subagents={mixed} onOpenSurface={vi.fn()} />);
    await user.click(groupButton());
    const composer = screen.getByRole("button", { name: "Open Composer in Background tasks, Completed" });
    await user.hover(composer);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => { vi.advanceTimersByTime(250); });
    const card = screen.getByRole("tooltip");
    expect(card).toHaveTextContent("Composer");
    expect(card).toHaveTextContent("Completed");
    expect(card).toHaveTextContent("Composer findings ready.");
    await user.unhover(composer);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
