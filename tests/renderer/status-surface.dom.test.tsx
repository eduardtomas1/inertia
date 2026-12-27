import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  STATUS_AUTOFOCUS_ATTRIBUTE,
  StatusAction,
  StatusItem,
  StatusSurface,
  StatusSurfaceBoundary,
  StatusSurfaceProvider,
  useStatusReveal,
} from "../../src/renderer/src/components/status-surface/StatusSurface";
import {
  statusAnnouncements,
  statusItem as item,
  statusPanel,
  statusPanelBody,
  statusPanelFooter,
  statusSurface as surface,
} from "./support/status-surface";

function Working(): React.JSX.Element {
  return <StatusItem id="working" kind="working" icon={<i />} title="Working" detail={<span>59s</span>} announcement="Working" />;
}

function Question({ onAnswer = () => undefined }: { onAnswer?: () => void }): React.JSX.Element {
  return (
    <StatusItem id="question" kind="question" tone="attention" icon={<i />} title="Question" detail="Which port?" defaultExpanded>
      <button type="button" {...{ [STATUS_AUTOFOCUS_ATTRIBUTE]: "" }} onClick={onAnswer}>3000</button>
      <button type="button">8080</button>
    </StatusItem>
  );
}

function Limit(): React.JSX.Element {
  return (
    <StatusItem
      id="limit"
      kind="limit"
      tone="attention"
      icon={<i />}
      title="Usage limit reached"
      detail={<time>Resets at 3:00 PM</time>}
      announcement="Usage limit reached. Resets at 3:00 PM"
      actions={<StatusAction emphasis="primary">Resume at reset</StatusAction>}
    />
  );
}

function Approval(): React.JSX.Element {
  return <StatusItem id="approval" kind="approval" tone="attention" icon={<i />} title="Approval needed" announcement="Approval needed: npm test" />;
}

function Failure(): React.JSX.Element {
  return <StatusItem id="error" kind="error" tone="danger" icon={<i />} title="Could not attach file" announcement="Could not attach file" />;
}

function Arrivals({
  children,
  arriving,
}: {
  children: React.ReactNode;
  arriving: Readonly<Record<string, React.ReactNode>>;
}): React.JSX.Element {
  const [arrived, setArrived] = useState<readonly string[]>([]);
  return (
    <StatusSurfaceProvider scope="chat">
      {children}
      {arrived.map((name) => <span key={name}>{arriving[name]}</span>)}
      <StatusSurface onReturnFocus={() => screen.getByRole("textbox", { name: "composer" }).focus()} />
      <input aria-label="composer" />
      {Object.keys(arriving).map((name) => (
        <span key={name}>
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setArrived((current) => [...current, name])}
          >
            {`${name} arrives`}
          </button>
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setArrived((current) => current.filter((present) => present !== name))}
          >
            {`${name} leaves`}
          </button>
        </span>
      ))}
    </StatusSurfaceProvider>
  );
}

function press(name: string): void {
  act(() => screen.getByRole("button", { name }).click());
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("status surface", () => {
  it("renders nothing visible until an item is declared", () => {
    render(<StatusSurfaceProvider scope="chat"><StatusSurface /></StatusSurfaceProvider>);
    expect(surface().querySelector(".status-surface-body")).toBeEmptyDOMElement();
    expect(surface()).not.toHaveAttribute("data-status-active");
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("is a landmark named Status for as long as it shows something, so a pending item can be reached by region", () => {
    const view = render(<StatusSurfaceProvider scope="chat"><Working /><StatusSurface /></StatusSurfaceProvider>);
    const region = screen.getByRole("region", { name: "Status" });
    expect(region).toBe(surface());
    expect(within(region).getByRole("group", { name: "Working" })).toBe(item());
    view.rerender(<StatusSurfaceProvider scope="chat"><StatusSurface /></StatusSurfaceProvider>);
    expect(screen.queryByRole("region")).toBeNull();
    expect(surface()).not.toHaveAttribute("aria-label");
  });

  it("refuses to render an item or a surface with no provider, so nothing can be dropped silently", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Working />)).toThrow("A status item needs a status surface around it.");
    expect(() => render(<StatusSurface />)).toThrow("A status item needs a status surface around it.");
  });

  it("shares the surface that is already there and makes its own only when there is none", () => {
    render(
      <StatusSurfaceBoundary scope="outer">
        <StatusSurfaceBoundary scope="inner">
          <Working />
        </StatusSurfaceBoundary>
        <StatusSurface />
      </StatusSurfaceBoundary>,
    );
    expect(surface()).toHaveAttribute("data-status-active", "working");
  });

  it("shows a declared item as a pill wherever it is declared in the tree", () => {
    render(
      <StatusSurfaceProvider scope="chat">
        <main><Working /></main>
        <footer><StatusSurface /></footer>
      </StatusSurfaceProvider>,
    );
    expect(surface()).toHaveAttribute("data-status-active", "working");
    expect(item()).toHaveAttribute("data-status-form", "pill");
    expect(item()).toHaveAttribute("data-status-tone", "neutral");
    expect(within(item()).getByText("Working")).toBeVisible();
    expect(within(item()).getByText("59s")).toBeVisible();
    expect(within(item()).queryByRole("button")).toBeNull();
    expect(screen.getByRole("main")).toBeEmptyDOMElement();
  });

  it("announces the active item once and keeps the timer out of the live region", () => {
    render(<StatusSurfaceProvider scope="chat"><Working /><StatusSurface /></StatusSurfaceProvider>);
    expect(statusAnnouncements("polite")).toEqual(["Working"]);
    expect(statusAnnouncements("assertive")).toEqual([]);
    expect(surface().querySelectorAll("[aria-live]")).toHaveLength(2);
    for (const region of surface().querySelectorAll("[aria-live]")) {
      expect(region).toHaveAttribute("aria-relevant", "additions text");
    }
    expect(surface().querySelector('[aria-live="polite"] > p')).toHaveAttribute("aria-atomic", "true");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces errors assertively", () => {
    render(
      <StatusSurfaceProvider scope="chat">
        <StatusItem id="error" kind="error" tone="danger" icon={<i />} title="Could not attach file" detail="The file is too large." />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect(statusAnnouncements("assertive")).toEqual(["Could not attach file. The file is too large."]);
    expect(statusAnnouncements("polite")).toEqual([]);
  });

  it("replaces working with whatever needs the user and returns to it afterwards", () => {
    render(<Arrivals arriving={{ limit: <Limit /> }}><Working /></Arrivals>);
    press("limit arrives");
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(statusAnnouncements("polite")).toEqual(["Usage limit reached. Resets at 3:00 PM"]);
    expect(within(item()).getByRole("button", { name: "Resume at reset" })).toHaveAttribute("data-emphasis", "primary");
    expect(within(item()).getByText("Item 1 of 2")).toBeInTheDocument();
    press("limit leaves");
    expect(surface()).toHaveAttribute("data-status-active", "working");
    expect(statusAnnouncements("polite")).toEqual(["Working"]);
  });

  it("opens any text that may be cut short in full, and keeps the pill plain when there is nothing more to read", async () => {
    const user = userEvent.setup();
    const long = "The provider did not answer in time, so nothing was compacted and the draft is still in the message box.";
    render(
      <StatusSurfaceProvider scope="chat">
        <StatusItem id="error" kind="error" tone="danger" icon={<i />} title="Could not compact" detail={long} />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect(item()).toHaveAttribute("data-status-form", "pill");
    const toggle = within(item()).getByRole("button", { name: /Could not compact/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(statusPanelBody().querySelector(".status-panel-text")).toHaveTextContent(long);
    expect(statusPanel().querySelector(".status-panel-footer")).toBeNull();
  });

  it("keeps the decisions in a footer outside the part of the panel that scrolls", () => {
    render(
      <StatusSurfaceProvider scope="chat">
        <StatusItem
          id="approval"
          kind="approval"
          icon={<i />}
          title="Approval needed"
          defaultExpanded
          footer={<button type="button">Decline</button>}
        >
          <p>a long command</p>
        </StatusItem>
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect([...statusPanel().children].map(({ className }) => className)).toEqual(["status-panel-body", "status-panel-footer"]);
    expect(within(statusPanelBody()).getByText("a long command")).toBeInTheDocument();
    expect(within(statusPanelBody()).queryByRole("button")).toBeNull();
    expect(within(statusPanelFooter()).getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("opens attention items as a panel without taking focus, and collapses with Escape", async () => {
    const user = userEvent.setup();
    render(
      <StatusSurfaceProvider scope="chat">
        <input aria-label="composer" autoFocus />
        <Question />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(screen.getByRole("textbox", { name: "composer" })).toHaveFocus();
    const toggle = within(item()).getByRole("button", { name: /Question/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    screen.getByRole("button", { name: "3000" }).focus();
    await user.keyboard("{Escape}");
    expect(item()).toHaveAttribute("data-status-form", "pill");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    expect(screen.queryByRole("button", { name: "3000" })).toBeNull();
  });

  it("leaves Escape to the input method while text is being composed", () => {
    const returnFocus = vi.fn();
    render(
      <StatusSurfaceProvider scope="chat">
        <StatusItem id="question" kind="question" icon={<i />} title="Question" defaultExpanded>
          <input aria-label="Your answer" />
        </StatusItem>
        <StatusSurface onReturnFocus={returnFocus} />
      </StatusSurfaceProvider>,
    );
    const answer = screen.getByRole("textbox", { name: "Your answer" });
    answer.focus();
    fireEvent.keyDown(answer, { key: "Escape", isComposing: true });
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(answer).toHaveFocus();
    fireEvent.keyDown(answer, { key: "Escape" });
    expect(item()).toHaveAttribute("data-status-form", "pill");
    expect(returnFocus).not.toHaveBeenCalled();
  });

  it("moves focus to the safe target when the user expands a pill and back out with Escape", async () => {
    const user = userEvent.setup();
    const returnFocus = vi.fn();
    render(
      <StatusSurfaceProvider scope="chat">
        <StatusItem id="question" kind="question" icon={<i />} title="Question">
          <button type="button">first</button>
          <button type="button" {...{ [STATUS_AUTOFOCUS_ATTRIBUTE]: "" }}>safe</button>
        </StatusItem>
        <StatusSurface onReturnFocus={returnFocus} />
      </StatusSurfaceProvider>,
    );
    const toggle = within(item()).getByRole("button", { name: /Question/ });
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "safe" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(toggle).toHaveFocus();
    expect(returnFocus).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(returnFocus).toHaveBeenCalledTimes(1);
  });

  it("opens the panel again when its owner reports something new after the person folded it", async () => {
    const user = userEvent.setup();
    function Harness(): React.JSX.Element {
      const [error, setError] = useState<string | null>(null);
      return (
        <StatusSurfaceProvider scope="chat">
          <StatusItem
            id="limit"
            kind="limit"
            icon={<i />}
            title="Usage limit reached"
            announcement={["Usage limit reached", error].filter(Boolean).join(". ")}
            defaultExpanded
            expandOn={error}
          >
            <p>{error ?? "Resets soon"}</p>
          </StatusItem>
          <StatusSurface />
          <button type="button" onClick={() => setError("The resume could not be scheduled.")}>fail</button>
        </StatusSurfaceProvider>
      );
    }
    render(<Harness />);
    await user.click(within(item()).getByRole("button", { name: /Usage limit reached/ }));
    expect(item()).toHaveAttribute("data-status-form", "pill");
    press("fail");
    expect(item()).toHaveAttribute("data-status-form", "panel");
    expect(statusPanelBody()).toHaveTextContent("The resume could not be scheduled.");
    expect(statusAnnouncements("polite")).toEqual(["Usage limit reached. The resume could not be scheduled."]);
  });

  it("counts pending items and steps between them while keeping focus on the stepper", async () => {
    const user = userEvent.setup();
    render(
      <StatusSurfaceProvider scope="chat">
        <Working />
        <Limit />
        <Question />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect(surface()).toHaveAttribute("data-status-active", "question");
    const stepper = within(item()).getByRole("group", { name: "Pending items" });
    expect(within(stepper).getByText("Item 1 of 2")).toBeInTheDocument();
    await user.click(within(stepper).getByRole("button", { name: "Next pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(within(item()).getByText("Item 2 of 2")).toBeInTheDocument();
    expect(within(item()).getByRole("button", { name: "Next pending item" })).toHaveFocus();
    expect(statusAnnouncements("polite")).toEqual([
      "Usage limit reached. Resets at 3:00 PM",
      "Question. Which port?",
      "Item 2 of 2. Usage limit reached. Resets at 3:00 PM",
    ]);
    await user.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(statusAnnouncements("polite").at(-1)).toBe("Item 1 of 2. Question. Which port?");
    await user.click(within(item()).getByRole("button", { name: "Previous pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(within(item()).getByRole("button", { name: "Previous pending item" })).toHaveFocus();
  });

  it("announces what arrives behind the item being shown", async () => {
    const user = userEvent.setup();
    render(<Arrivals arriving={{ limit: <Limit />, error: <Failure /> }}><Approval /></Arrivals>);
    expect(statusAnnouncements("polite")).toEqual(["Approval needed: npm test"]);
    press("limit arrives");
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    expect(statusAnnouncements("polite")).toEqual(["Approval needed: npm test", "Usage limit reached. Resets at 3:00 PM"]);

    await user.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    press("error arrives");
    expect(statusAnnouncements("assertive")).toEqual(["Could not attach file"]);
  });

  it("ends the person's choice when something more urgent arrives afterwards, and says so", async () => {
    const user = userEvent.setup();
    render(<Arrivals arriving={{ notice: <StatusItem id="notice" kind="notice" icon={<i />} title="Compacted" />, error: <Failure />, approval: <Approval /> }}><Limit /></Arrivals>);
    press("error arrives");
    await user.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    await user.click(screen.getByRole("textbox", { name: "composer" }));
    expect(surface()).toHaveAttribute("data-status-active", "limit");

    press("notice arrives");
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(statusAnnouncements("polite")).toContain("Compacted");

    press("approval arrives");
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    expect(within(item()).getByText("Item 1 of 4")).toBeInTheDocument();
    expect(statusAnnouncements("polite")).toContain("Approval needed: npm test");

    press("approval leaves");
    expect(surface()).toHaveAttribute("data-status-active", "error");
  });

  it("does not swap the item under the user's focus when something more urgent arrives", async () => {
    const user = userEvent.setup();
    const answer = vi.fn();
    render(<Arrivals arriving={{ approval: <Approval /> }}><Question onAnswer={answer} /></Arrivals>);
    screen.getByRole("button", { name: "3000" }).focus();
    await user.click(screen.getByRole("button", { name: "approval arrives" }));
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(within(item()).getByText("Item 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3000" })).toHaveFocus();
    expect(statusAnnouncements("polite")).toEqual(["Question. Which port?", "Approval needed: npm test"]);
    await user.click(screen.getByRole("textbox", { name: "composer" }));
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    expect(answer).not.toHaveBeenCalled();
  });

  it("keeps the item under the user's focus while the window is in the background", () => {
    const answer = vi.fn();
    render(<Arrivals arriving={{ approval: <Approval /> }}><Question onAnswer={answer} /></Arrivals>);
    const choice = screen.getByRole("button", { name: "3000" });
    choice.focus();
    fireEvent.focusOut(choice, { relatedTarget: null });
    fireEvent.blur(window);
    expect(choice).toHaveFocus();
    press("approval arrives");
    expect(surface()).toHaveAttribute("data-status-active", "question");
    fireEvent.focus(window);
    fireEvent.focusIn(choice, { relatedTarget: null });
    fireEvent.keyDown(choice, { key: "Enter" });
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(answer).not.toHaveBeenCalled();
  });

  it("returns focus to the composer when the focused item leaves and another takes its place", () => {
    render(<Arrivals arriving={{ question: <Question /> }}><Limit /></Arrivals>);
    press("question arrives");
    screen.getByRole("button", { name: "3000" }).focus();
    press("question leaves");
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(screen.getByRole("textbox", { name: "composer" })).toHaveFocus();
  });

  it("keeps focus on the same item when only the focused control goes away", () => {
    function Harness(): React.JSX.Element {
      const [offered, setOffered] = useState(true);
      return (
        <StatusSurfaceProvider scope="chat">
          <StatusItem
            id="limit"
            kind="limit"
            icon={<i />}
            title="Usage limit reached"
            actions={(
              <>
                {offered && <StatusAction onClick={() => setOffered(false)}>Not now</StatusAction>}
                <StatusAction aria-disabled="true">Unavailable</StatusAction>
                <StatusAction>Resume at reset</StatusAction>
              </>
            )}
          />
          <StatusSurface onReturnFocus={() => screen.getByRole("textbox", { name: "composer" }).focus()} />
          <input aria-label="composer" />
        </StatusSurfaceProvider>
      );
    }
    render(<Harness />);
    const snooze = screen.getByRole("button", { name: "Not now" });
    snooze.focus();
    act(() => snooze.click());
    expect(screen.getByRole("button", { name: "Resume at reset" })).toHaveFocus();
  });

  it("does not move focus when something arrives or leaves while the person is typing elsewhere", () => {
    render(<Arrivals arriving={{ question: <Question />, error: <Failure /> }}><Limit /></Arrivals>);
    const composer = screen.getByRole("textbox", { name: "composer" });
    composer.focus();
    press("question arrives");
    press("error arrives");
    press("error leaves");
    press("question leaves");
    expect(composer).toHaveFocus();
  });

  it("forgets the person's choice and what they opened when the conversation changes, and keeps what is still declared", async () => {
    const user = userEvent.setup();
    function Chat({ scope }: { scope: string }): React.JSX.Element {
      return (
        <StatusSurfaceProvider scope={scope}>
          <StatusItem id="connection" kind="connection" icon={<i />} title="The local service stopped" />
          <StatusItem id="question" kind="question" icon={<i />} title="Question" detail="Which port?" />
          <StatusSurface />
        </StatusSurfaceProvider>
      );
    }
    const view = render(<Chat scope="first" />);
    expect(surface()).toHaveAttribute("data-status-active", "connection");
    await user.click(within(item()).getByRole("button", { name: "Next pending item" }));
    await user.click(within(item()).getByRole("button", { name: /Question/ }));
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(item()).toHaveAttribute("data-status-form", "panel");
    await user.click(document.body);

    view.rerender(<Chat scope="second" />);
    expect(surface()).toHaveAttribute("data-status-active", "connection");
    expect(within(item()).getByText("Item 1 of 2")).toBeInTheDocument();
    await user.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(item()).toHaveAttribute("data-status-form", "pill");

    view.rerender(<Chat scope="first" />);
    expect(surface()).toHaveAttribute("data-status-active", "connection");
  });

  it("forgets what was opened for an item that left, so the same id starts fresh", async () => {
    const user = userEvent.setup();
    render(<Arrivals arriving={{ question: <Question /> }}><Working /></Arrivals>);
    press("question arrives");
    await user.click(within(item()).getByRole("button", { name: /Question/ }));
    expect(item()).toHaveAttribute("data-status-form", "pill");
    await user.click(screen.getByRole("textbox", { name: "composer" }));
    press("question leaves");
    press("question arrives");
    expect(item()).toHaveAttribute("data-status-form", "panel");
  });

  it("keeps an item's place and stays quiet when one component hands the same item to another", () => {
    function Harness(): React.JSX.Element {
      const [loaded, setLoaded] = useState(false);
      const approval = { id: "approval", kind: "approval", icon: <i />, title: "Approval needed", announcement: "Approval needed: npm test" } as const;
      return (
        <StatusSurfaceProvider scope="chat">
          {loaded
            ? <section><StatusItem {...approval} defaultExpanded><p>full controls</p></StatusItem></section>
            : <StatusItem {...approval} busy />}
          <StatusItem id="approval-two" kind="approval" icon={<i />} title="Approval needed" announcement="Approval needed: npm run build" />
          <StatusSurface />
          <button type="button" onClick={() => setLoaded(true)}>load</button>
        </StatusSurfaceProvider>
      );
    }
    render(<Harness />);
    const line = surface().querySelector('[aria-live="polite"] > p');
    expect(item()).toHaveAttribute("aria-busy", "true");
    press("load");
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    expect(within(item()).getByText("Item 1 of 2")).toBeInTheDocument();
    expect(item()).toHaveTextContent("full controls");
    expect(statusAnnouncements("polite")).toEqual(["Approval needed: npm test", "Approval needed: npm run build"]);
    expect(surface().querySelector('[aria-live="polite"] > p')).toBe(line);
  });

  it("treats an item that turns into a different kind as a new arrival", () => {
    function Harness(): React.JSX.Element {
      const [failed, setFailed] = useState(false);
      return (
        <StatusSurfaceProvider scope="chat">
          <StatusItem id="compaction" kind={failed ? "error" : "activity"} icon={<i />} title={failed ? "Could not compact" : "Compacting context…"} />
          <StatusSurface />
          <button type="button" onClick={() => setFailed(true)}>fail</button>
        </StatusSurfaceProvider>
      );
    }
    render(<Harness />);
    expect(statusAnnouncements("polite")).toEqual(["Compacting context…"]);
    press("fail");
    expect(statusAnnouncements("polite")).toEqual([]);
    expect(statusAnnouncements("assertive")).toEqual(["Could not compact"]);
  });

  it("reveals a named item, expands it and focuses its safe target", () => {
    const { result } = renderHook(() => useStatusReveal(), {
      wrapper: ({ children }) => (
        <StatusSurfaceProvider scope="chat">
          {children}
          <StatusItem id="approval" kind="approval" icon={<i />} title="Approval needed" />
          <StatusItem id="question" kind="question" icon={<i />} title="Question">
            <button type="button" {...{ [STATUS_AUTOFOCUS_ATTRIBUTE]: "" }}>safe</button>
          </StatusItem>
          <StatusSurface />
        </StatusSurfaceProvider>
      ),
    });
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    let focused = false;
    act(() => { focused = result.current("question"); });
    expect(focused).toBe(true);
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(screen.getByRole("button", { name: "safe" })).toHaveFocus();
    act(() => { focused = result.current("missing"); });
    expect(focused).toBe(false);
  });

  it("offers a labelled dismiss control", async () => {
    const user = userEvent.setup();
    const dismiss = vi.fn();
    render(
      <StatusSurfaceProvider scope="chat">
        <StatusItem id="error" kind="error" tone="danger" icon={<i />} title="Could not attach file" dismiss={{ label: "Dismiss error", onDismiss: dismiss }} />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
