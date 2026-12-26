import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  STATUS_AUTOFOCUS_ATTRIBUTE,
  StatusAction,
  StatusItem,
  StatusSurface,
  StatusSurfaceProvider,
  useStatusReveal,
} from "../../src/renderer/src/components/status-surface/StatusSurface";

function surface(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-status-surface]");
  if (!element) throw new Error("status surface is not mounted");
  return element;
}

function item(): HTMLElement {
  const element = surface().querySelector<HTMLElement>(".status-item");
  if (!element) throw new Error("status surface shows no item");
  return element;
}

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
      detail="Resets at 3:00 PM"
      actions={<StatusAction emphasis="primary">Resume at reset</StatusAction>}
    />
  );
}

describe("status surface", () => {
  it("renders nothing visible until an item is declared", () => {
    render(<StatusSurfaceProvider><StatusSurface /></StatusSurfaceProvider>);
    expect(surface().querySelector(".status-surface-body")).toBeEmptyDOMElement();
    expect(surface()).not.toHaveAttribute("data-status-active");
  });

  it("shows a declared item as a pill wherever it is declared in the tree", () => {
    render(
      <StatusSurfaceProvider>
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
    render(<StatusSurfaceProvider><Working /><StatusSurface /></StatusSurfaceProvider>);
    expect(surface().querySelector('[aria-live="polite"]')).toHaveTextContent(/^Working$/);
    expect(surface().querySelector('[aria-live="assertive"]')).toBeEmptyDOMElement();
    expect(surface().querySelectorAll("[aria-live]")).toHaveLength(2);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces errors assertively", () => {
    render(
      <StatusSurfaceProvider>
        <StatusItem id="error" kind="error" tone="danger" icon={<i />} title="Could not attach file" detail="The file is too large." />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect(surface().querySelector('[aria-live="assertive"]')).toHaveTextContent("Could not attach file. The file is too large.");
    expect(surface().querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
  });

  it("replaces working with whatever needs the user and returns to it afterwards", () => {
    function Harness(): React.JSX.Element {
      const [limited, setLimited] = useState(true);
      return (
        <StatusSurfaceProvider>
          <Working />
          {limited && <Limit />}
          <StatusSurface />
          <button type="button" onClick={() => setLimited(false)}>resolve</button>
        </StatusSurfaceProvider>
      );
    }
    render(<Harness />);
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(within(item()).getByRole("button", { name: "Resume at reset" })).toHaveAttribute("data-emphasis", "primary");
    expect(within(item()).queryByRole("group", { name: "Pending items" })).toBeNull();
    act(() => screen.getByRole("button", { name: "resolve" }).click());
    expect(surface()).toHaveAttribute("data-status-active", "working");
  });

  it("opens attention items as a panel without taking focus, and collapses with Escape", async () => {
    const user = userEvent.setup();
    render(
      <StatusSurfaceProvider>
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

  it("moves focus to the safe target when the user expands a pill and back out with Escape", async () => {
    const user = userEvent.setup();
    const returnFocus = vi.fn();
    render(
      <StatusSurfaceProvider>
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

  it("counts pending items and steps between them while keeping focus on the stepper", async () => {
    const user = userEvent.setup();
    render(
      <StatusSurfaceProvider>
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
    await user.click(within(item()).getByRole("button", { name: "Next pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "question");
    await user.click(within(item()).getByRole("button", { name: "Previous pending item" }));
    expect(surface()).toHaveAttribute("data-status-active", "limit");
    expect(within(item()).getByRole("button", { name: "Previous pending item" })).toHaveFocus();
  });

  it("does not swap the item under the user's focus when something more urgent arrives", async () => {
    const user = userEvent.setup();
    const answer = vi.fn();
    function Harness(): React.JSX.Element {
      const [approval, setApproval] = useState(false);
      return (
        <StatusSurfaceProvider>
          <Question onAnswer={answer} />
          {approval && <StatusItem id="approval" kind="approval" tone="attention" icon={<i />} title="Approval needed" />}
          <StatusSurface />
          <input aria-label="composer" />
          <button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => setApproval(true)}>arrive</button>
        </StatusSurfaceProvider>
      );
    }
    render(<Harness />);
    screen.getByRole("button", { name: "3000" }).focus();
    await user.click(screen.getByRole("button", { name: "arrive" }));
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(within(item()).getByText("Item 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3000" })).toHaveFocus();
    await user.click(screen.getByRole("textbox", { name: "composer" }));
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    expect(answer).not.toHaveBeenCalled();
  });

  it("reveals a named item, expands it and focuses its safe target", () => {
    let reveal: (id: string) => boolean = () => false;
    function Revealer(): null {
      reveal = useStatusReveal();
      return null;
    }
    render(
      <StatusSurfaceProvider>
        <Revealer />
        <StatusItem id="approval" kind="approval" icon={<i />} title="Approval needed" />
        <StatusItem id="question" kind="question" icon={<i />} title="Question">
          <button type="button" {...{ [STATUS_AUTOFOCUS_ATTRIBUTE]: "" }}>safe</button>
        </StatusItem>
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    expect(surface()).toHaveAttribute("data-status-active", "approval");
    let focused = false;
    act(() => { focused = reveal("question"); });
    expect(focused).toBe(true);
    expect(surface()).toHaveAttribute("data-status-active", "question");
    expect(screen.getByRole("button", { name: "safe" })).toHaveFocus();
    act(() => { focused = reveal("missing"); });
    expect(focused).toBe(false);
  });

  it("offers a labelled dismiss control", async () => {
    const user = userEvent.setup();
    const dismiss = vi.fn();
    render(
      <StatusSurfaceProvider>
        <StatusItem id="error" kind="error" tone="danger" icon={<i />} title="Could not attach file" dismiss={{ label: "Dismiss error", onDismiss: dismiss }} />
        <StatusSurface />
      </StatusSurfaceProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
