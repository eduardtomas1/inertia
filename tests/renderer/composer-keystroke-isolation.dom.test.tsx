import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Counted = (props: object) => React.ReactNode;

const renders = vi.hoisted(() => ({
  ComposerToolbar: 0,
  ComposerAttachActions: 0,
  ComposerMessageActions: 0,
}));

const counted = vi.hoisted(() => (
  memo: (component: Counted) => unknown,
  component: unknown,
  name: "ComposerToolbar" | "ComposerAttachActions" | "ComposerMessageActions",
): unknown => {
  const target = component as { type?: Counted } | Counted;
  const inner = typeof target === "function" ? target : target.type!;
  const wrapped: Counted = (props) => {
    renders[name] += 1;
    return inner(props);
  };
  return typeof target === "function" ? wrapped : memo(wrapped);
});

vi.mock("../../src/renderer/src/components/composer/ComposerToolbar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/composer/ComposerToolbar")>();
  const { memo } = await import("react");
  return { ...actual, ComposerToolbar: counted(memo, actual.ComposerToolbar, "ComposerToolbar") };
});

vi.mock("../../src/renderer/src/components/composer/ComposerEntryActions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/renderer/src/components/composer/ComposerEntryActions")>();
  const { memo } = await import("react");
  return {
    ...actual,
    ComposerAttachActions: counted(memo, actual.ComposerAttachActions, "ComposerAttachActions"),
    ComposerMessageActions: counted(memo, actual.ComposerMessageActions, "ComposerMessageActions"),
  };
});

import { Composer } from "../../src/renderer/src/components/composer/Composer";
import { composerProps, conversation, routedProvider } from "./composer-fixtures";

function resetRenders(): void {
  renders.ComposerToolbar = 0;
  renders.ComposerAttachActions = 0;
  renders.ComposerMessageActions = 0;
}

afterEach(() => {
  cleanup();
  resetRenders();
  window.localStorage.clear();
});

describe("Composer keystroke isolation", () => {
  it("does not re-render the toolbar, the attach buttons or the send while typing or moving the caret", async () => {
    const active = conversation("keystroke-isolation");
    render(
      <Composer
        {...composerProps(active, {
          providers: [routedProvider],
        })}
      />,
    );
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    const textarea = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    // Wait past initial mount; reset counter right before typing.
    expect(Math.min(...Object.values(renders))).toBeGreaterThan(0);
    resetRenders();

    let draft = "";
    for (let index = 0; index < 60; index += 1) {
      draft += index % 10 === 9 ? " " : "a";
      act(() => {
        fireEvent.change(textarea, { target: { value: draft } });
      });
    }
    for (let caret = 0; caret < 20; caret += 1) {
      act(() => {
        textarea.selectionStart = caret;
        textarea.selectionEnd = caret;
        fireEvent.select(textarea);
      });
    }

    // Only the empty -> non-empty transition changes canStashPrompt / awaitingInput / primaryAction.
    expect(renders.ComposerToolbar).toBeLessThanOrEqual(2);
    expect(renders.ComposerMessageActions).toBeLessThanOrEqual(2);
    expect(renders.ComposerAttachActions).toBe(0);
    expect(textarea.value).toBe(draft);
    await act(async () => {
      await vi.dynamicImportSettled();
    });
  });
});
