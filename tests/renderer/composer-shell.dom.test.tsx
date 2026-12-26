import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Composer } from "../../src/renderer/src/components/Composer";
import type { QueueCommandRunner } from "../../src/renderer/src/components/composer/runtimeQueueClient";
import { WatcherContext } from "../../src/renderer/src/components/watcher/watcherContext";
import type { MessageQueueResult, QueuedMessage } from "../../src/shared/queued-messages";
import { readSourceText } from "../helpers/source-text";
import { composerProps, conversation } from "./composer-fixtures";
import { WATCHER_ID, link, surfaceModel } from "./watcher-fixtures";

afterEach(() => {
  window.localStorage.clear();
});

describe("composer shell", () => {
  it("names only the input triggers this chat supports in its placeholder", () => {
    const current = conversation("placeholder-chat");
    const skills = { kind: "codex-native", available: true, label: "Codex skills" } as const;
    const view = render(<Composer {...composerProps(current)} />);
    const input = () => screen.getByRole("textbox", { name: "Message" });
    expect(input()).toHaveAttribute("placeholder", "Ask anything. @ files, / commands");
    view.rerender(<Composer {...composerProps(current, { skillsCapability: skills })} />);
    expect(input()).toHaveAttribute("placeholder", "Ask anything. @ files, $ skills, / commands");
    view.rerender(<Composer {...composerProps(current, { hasVisibleHistory: true, skillsCapability: skills })} />);
    expect(input()).toHaveAttribute("placeholder", "Follow up. @ files, $ skills, / commands");
    view.rerender(<Composer {...composerProps(current, {
      hasVisibleHistory: true,
      skillsCapability: { kind: "unavailable", available: false, label: "Skills unavailable", reason: "Not supported" },
    })} />);
    expect(input()).toHaveAttribute("placeholder", "Follow up. @ files, / commands");
    view.rerender(<Composer {...composerProps(current, { hasVisibleHistory: true, running: true, skillsCapability: skills })} />);
    expect(input()).toHaveAttribute("placeholder", "Enter sends · Tab queues");
    expect(input()).toHaveAccessibleName("Message");
  });

  it("keeps the placeholder truthful while disabled, compacting, run-locked and discovering skills", async () => {
    const skills = { kind: "codex-native", available: true, label: "Codex skills" } as const;
    const input = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
    const skillMenu = () => screen.queryByRole("listbox", { name: "Skill suggestions" });
    const typeSkillTrigger = () => fireEvent.change(input(), { target: { value: "$" } });
    const clear = () => fireEvent.change(input(), { target: { value: "" } });

    const disabled = render(<Composer {...composerProps(conversation("disabled-chat"), { disabled: true, skillsCapability: skills })} />);
    expect(input()).toHaveAttribute("placeholder", "Ask anything.");
    disabled.rerender(<Composer {...composerProps(conversation("disabled-chat"), { disabled: true, hasVisibleHistory: true, running: true, skillsCapability: skills })} />);
    expect(input()).toHaveAttribute("placeholder", "Follow up.");
    disabled.rerender(<Composer {...composerProps(conversation("disabled-chat"), { disabled: true, skillsCapability: skills })} />);
    typeSkillTrigger();
    await act(async () => undefined);
    expect(skillMenu()).toBeNull();
    disabled.unmount();

    const compacting = render(<Composer {...composerProps(conversation("compacting-chat"), {
      hasVisibleHistory: true,
      skillsCapability: skills,
      compaction: { state: "compacting", trigger: "on-return", startedAt: "2026-10-31T09:00:00.000Z" },
    })} />);
    expect(input()).toHaveAttribute("placeholder", "Follow up. @ files, $ skills, / commands");
    typeSkillTrigger();
    expect(await screen.findByRole("listbox", { name: "Skill suggestions" })).toBeInTheDocument();
    clear();
    compacting.unmount();

    const locked = render(
      <WatcherContext.Provider value={surfaceModel({ watchers: [link()] })}>
        <Composer {...composerProps(conversation(WATCHER_ID), { skillsCapability: skills })} />
      </WatcherContext.Provider>,
    );
    expect(locked.container.querySelector('[data-composer-setting="run-lock"]')).toHaveTextContent("Read-only watcher");
    expect(input()).toHaveAttribute("placeholder", "Ask anything. @ files, $ skills, / commands");
    typeSkillTrigger();
    expect(await screen.findByRole("listbox", { name: "Skill suggestions" })).toBeInTheDocument();
    clear();
    locked.unmount();

    const loading = render(<Composer {...composerProps(conversation("skills-loading-chat"), { skillsCapability: null, skillsLoading: true })} />);
    expect(input()).toHaveAttribute("placeholder", "Ask anything. @ files, / commands");
    typeSkillTrigger();
    await act(async () => undefined);
    expect(skillMenu()).toBeNull();
    clear();
    loading.rerender(<Composer {...composerProps(conversation("skills-loading-chat"), { skillsCapability: skills, skillsLoading: true })} />);
    expect(input()).toHaveAttribute("placeholder", "Ask anything. @ files, $ skills, / commands");
    typeSkillTrigger();
    expect(await screen.findByText("Discovering skills…")).toBeInTheDocument();
    expect(skillMenu()).toBeInTheDocument();
  });

  it("keeps attach, model, mode, usage, and send in view and puts the rest behind More tools", async () => {
    const view = render(<Composer {...composerProps(conversation("tools-chat"))} />);
    const controls = screen.getByRole("group", { name: "Composer controls" });
    const toggle = within(controls).getByRole("button", { name: "More tools" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(screen.getByRole("group", { name: "Attach" })).getByRole("button", { name: /^Attach/u })).toBeVisible();
    expect(within(controls).getByRole("button", { name: /^Choose model/u })).toBeVisible();
    expect(within(screen.getByRole("group", { name: "Message actions" })).getByRole("button", { name: "Send message" })).toBeVisible();
    const tray = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(tray).not.toBeVisible();
    expect(within(tray).getByRole("group", { name: "Add context", hidden: true })).toBeInTheDocument();
    expect(within(controls).getByRole("group", { name: "Usage" })).toBeVisible();
    expect(tray.contains(within(controls).getByRole("group", { name: "Usage" }))).toBe(false);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(tray).toBeVisible();
    expect(tray.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.parentElement?.lastElementChild).toBe(toggle);
    await waitFor(() => expect(within(tray).getByRole("button", { name: /^Prompt presets/u })).toBeVisible());
    view.unmount();

    render(<Composer {...composerProps(conversation("tools-chat-again"))} />);
    expect(screen.getByRole("button", { name: "More tools" })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "More tools" }));
    expect(window.localStorage.getItem("inertia:composer-tools:v1")).toBe("closed");
  });

  it("opens and closes More tools in every mounted composer and follows other windows", () => {
    window.localStorage.setItem("inertia:composer-tools:v1", "closed");
    render(
      <>
        <section aria-label="First pane"><Composer {...composerProps(conversation("tools-first-pane"))} /></section>
        <section aria-label="Second pane"><Composer {...composerProps(conversation("tools-second-pane"))} /></section>
      </>,
    );
    const toggle = (pane: string) => within(screen.getByRole("region", { name: pane })).getByRole("button", { name: "More tools" });
    expect(toggle("Second pane")).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle("First pane"));
    expect(toggle("First pane")).toHaveAttribute("aria-expanded", "true");
    expect(toggle("Second pane")).toHaveAttribute("aria-expanded", "true");

    act(() => {
      window.localStorage.setItem("inertia:composer-tools:v1", "closed");
      window.dispatchEvent(new StorageEvent("storage", { key: "inertia:composer-tools:v1", newValue: "closed" }));
    });
    expect(toggle("First pane")).toHaveAttribute("aria-expanded", "false");
    expect(toggle("Second pane")).toHaveAttribute("aria-expanded", "false");
  });

  it("still opens and closes More tools when the preference cannot be saved", () => {
    window.localStorage.setItem("inertia:composer-tools:v1", "closed");
    const write = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is read-only", "SecurityError");
    });
    render(<Composer {...composerProps(conversation("tools-unsaved"))} />);
    const toggle = screen.getByRole("button", { name: "More tools" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    write.mockRestore();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(window.localStorage.getItem("inertia:composer-tools:v1")).toBe("closed");
  });

  it("keeps the open tray at its full width and lets it take the options' place only when both cannot fit", () => {
    const css = readSourceText("src/renderer/src/components/composer/ComposerSurface.css");
    const tray = css.slice(css.indexOf(".composer-shell .composer-more-tools {"), css.indexOf("}", css.indexOf(".composer-shell .composer-more-tools {")));
    expect(tray).toContain("flex: 0 0 auto;");
    expect(tray).not.toContain("min-width: 0");
    expect(css).toContain(".composer-shell .composer-options {\n  flex: 0 1 auto;\n  min-width: 0;\n  gap: var(--composer-chip-gap);\n}");
    expect(css).toContain('@container (max-width: 320px) {\n  .composer-shell .composer-primary-rail:has(> .composer-more-tools:not([hidden])) > .composer-options {\n    display: none;\n  }');
  });

  it("offers no More tools toggle when the composer has no extra tools", () => {
    render(<Composer {...composerProps(conversation("no-tools-chat"), { promptPresetsEnabled: false, promptStashEnabled: false })} />);
    expect(screen.queryByRole("button", { name: "More tools" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeVisible();
  });

  it("ends the footer with the usage chip, then the tools it opened, then the overflow button", () => {
    const style = document.createElement("style");
    style.textContent = readSourceText("src/renderer/src/components/composer/ComposerFooter.css");
    document.head.append(style);
    const view = render(<Composer {...composerProps(conversation("ring-with-tools"))} />);
    const usage = screen.getByRole("group", { name: "Usage" });
    expect(usage.parentElement).toHaveClass("composer-primary-rail");
    expect(getComputedStyle(usage.parentElement!).justifyContent).toBe("flex-end");
    expect(usage.nextElementSibling).toHaveClass("composer-more-tools");
    expect(usage.parentElement?.lastElementChild).toBe(screen.getByRole("button", { name: "More tools" }));
    view.unmount();

    render(<Composer {...composerProps(conversation("ring-without-tools"), { promptPresetsEnabled: false, promptStashEnabled: false })} />);
    expect(screen.queryByRole("button", { name: "More tools" })).toBeNull();
    const tray = screen.getByRole("group", { name: "Usage" }).nextElementSibling;
    expect(tray).toHaveClass("composer-more-tools");
    expect(tray).not.toBeVisible();
    expect(tray?.nextElementSibling).toHaveClass("composer-more-control");
    expect(tray?.nextElementSibling).not.toHaveAttribute("data-overflow");
    expect(tray?.nextElementSibling?.nextElementSibling ?? null).toBeNull();
    style.remove();
  });

  it("attaches a queued message to the composer as its own row with a visible Send now action", async () => {
    const current = conversation("11111111-1111-4111-8111-111111111191");
    const entry: QueuedMessage = {
      id: "22222222-2222-4222-8222-222222222291",
      conversationId: current.id,
      content: "Run the release checks",
      createdAt: "2026-08-21T10:00:00.000Z",
      attachments: [],
      state: "waiting",
      error: null,
      turnId: null,
      userMessageId: null,
    };
    const onQueueCommand = vi.fn<QueueCommandRunner>(async (): Promise<MessageQueueResult> => ({
      kind: "message.queue",
      conversationId: current.id,
      entries: [entry],
      receipt: null,
    }));
    const latestTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-running",
      status: "running" as const,
      harnessId: "codex-app-server" as const,
    };
    render(<Composer {...composerProps(current, { running: true, latestTurn, onQueueCommand })} />);
    const queue = await screen.findByRole("list", { name: "Queued messages" }, { timeout: 5_000 });
    const composer = screen.getByRole("region", { name: "Message composer" });
    expect(queue.closest(".composer-queue-slot")?.parentElement).toBe(composer);
    expect(composer.firstElementChild).toHaveClass("composer-queue-slot");
    const row = within(queue).getByRole("listitem");
    expect(row.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(row.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(row).toHaveTextContent(/^Run the release checksQueuedSend now$/u);
    expect(within(queue).getByRole("button", { name: "Send queued message now" })).toHaveTextContent("Send now");
    expect(within(queue).getByRole("button", { name: "Remove queued message" })).toHaveTextContent("");
  });

  it.each([
    ["codex-app-server", "Send queued message now", "Send now"],
    ["claude-agent-sdk", "Send queued message now", "Send now"],
    ["kimi-acp", "Stop and send queued message", "Stop and send"],
  ] as const)("offers %s on a queued message during a %s turn with an empty composer", async (harnessId, buttonName, label) => {
    const current = conversation("11111111-1111-4111-8111-111111111192");
    const entry: QueuedMessage = {
      id: "22222222-2222-4222-8222-222222222292",
      conversationId: current.id,
      content: "Look at this too",
      createdAt: "2026-08-21T10:00:00.000Z",
      attachments: [],
      state: "waiting",
      error: null,
      turnId: null,
      userMessageId: null,
    };
    const onQueueCommand = vi.fn<QueueCommandRunner>(async (): Promise<MessageQueueResult> => ({
      kind: "message.queue",
      conversationId: current.id,
      entries: [entry],
      receipt: null,
    }));
    const latestTurn = {
      ...({} as NonNullable<React.ComponentProps<typeof Composer>["latestTurn"]>),
      id: "turn-running",
      status: "running" as const,
      harnessId,
    };
    render(<Composer {...composerProps(current, { running: true, latestTurn, onQueueCommand })} />);
    const queue = await screen.findByRole("list", { name: "Queued messages" }, { timeout: 5_000 });
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("");
    const action = within(queue).getByRole("button", { name: buttonName });
    expect(action).toHaveTextContent(label);
    expect(action).toBeEnabled();
  });
});
