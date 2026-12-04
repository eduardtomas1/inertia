import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { ChangesPanel } from "../../src/renderer/src/components/ChangesPanel";
import type { ChangedFile, DiffReviewState } from "../../src/shared/contracts";
import { diffLineText } from "../helpers/diff-line-text";

const file: ChangedFile = {
  path: "README.md",
  status: "modified",
  insertions: 2,
  deletions: 2,
  untracked: false,
  staged: false,
  unstaged: true,
  indexStatus: ".",
  worktreeStatus: "M",
};

const patch = [
  "diff --git a/README.md b/README.md",
  "--- a/README.md",
  "+++ b/README.md",
  "@@ -1 +1 @@",
  "-first before",
  "+first after",
  "@@ -20 +20 @@",
  "-second before",
  "+second after",
  "",
].join("\n");

function ReviewedChanges(): React.JSX.Element {
  const [reviewStates, setReviewStates] = useState<DiffReviewState[]>([]);
  return (
    <ChangesPanel
      files={[file]}
      diff={{ patch, truncated: false, files: [file] }}
      selectedPath="README.md"
      summary={null}
      reviewStates={reviewStates}
      onSelectFile={vi.fn()}
      onAsk={vi.fn(async () => undefined)}
      onRequestRevision={vi.fn(async () => undefined)}
      onRevert={vi.fn(async () => undefined)}
      onSetReviewState={async (state) => {
        setReviewStates((current) => [...current, {
          ...state,
          conversationId: "conversation-review",
          stale: false,
          updatedAt: "2026-09-15T10:00:00.000Z",
        }]);
      }}
      onCreateNote={vi.fn(async () => undefined)}
      onUpdateNote={vi.fn(async () => undefined)}
      onDeleteNote={vi.fn(async () => undefined)}
      onAddTextToPrompt={vi.fn()}
      onAddToPrompt={vi.fn()}
    />
  );
}

it("filters hunks through the counted review menu of the toolbar chip instead of a passive select", async () => {
  const view = render(<ReviewedChanges />);
  await screen.findByText(diffLineText("first after"));
  const trigger = screen.getByRole("button", { name: /^\d+ of \d+ hunks reviewed/u });
  const openFilter = () => {
    if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
    return within(screen.getByRole("menu", { name: "Review" })).getByRole("group", { name: "Filter review state" });
  };
  const option = (name: string) => within(openFilter()).getByRole("menuitemradio", { name: new RegExp(`^${name} \\d`, "iu") });
  const counts = () => within(openFilter()).getAllByRole("menuitemradio").map((item) => item.textContent);
  const rows = () => [...view.container.querySelectorAll(".diff-filter-row")];

  expect(screen.queryByRole("combobox", { name: "Filter review state" })).not.toBeInTheDocument();
  expect(trigger).toHaveAccessibleName("0 of 2 hunks reviewed");
  expect(trigger).toHaveTextContent("0/2 reviewed");
  expect(counts()).toEqual(["All2", "Unreviewed2", "Reviewed0"]);
  expect(option("all")).toHaveAttribute("aria-checked", "true");
  expect(option("all")).toHaveFocus();
  fireEvent.keyDown(option("all"), { key: "Escape" });
  expect(screen.queryByRole("menu", { name: "Review" })).toBeNull();
  expect(trigger).toHaveFocus();
  expect(rows()).toHaveLength(2);
  expect(rows().every((row) => !row.hasAttribute("inert"))).toBe(true);

  fireEvent.click(screen.getAllByRole("button", { name: "Mark reviewed" })[0]!);
  await waitFor(() => expect(trigger).toHaveAccessibleName("1 of 2 hunks reviewed"));
  expect(counts()).toEqual(["All2", "Unreviewed1", "Reviewed1"]);

  fireEvent.click(option("reviewed"));
  expect(screen.queryByRole("menu", { name: "Review" })).toBeNull();
  expect(trigger).toHaveAccessibleName("1 of 2 hunks reviewed, showing reviewed");
  expect(option("reviewed")).toHaveAttribute("aria-checked", "true");
  expect(option("all")).toHaveAttribute("aria-checked", "false");
  expect(option("unreviewed")).toHaveAttribute("aria-checked", "false");
  expect(rows().map((row) => row.hasAttribute("inert"))).toEqual([false, true]);

  fireEvent.click(option("unreviewed"));
  expect(option("unreviewed")).toHaveAttribute("aria-checked", "true");
  expect(rows().map((row) => row.hasAttribute("inert"))).toEqual([true, false]);

  fireEvent.click(option("all"));
  expect(rows().map((row) => row.hasAttribute("inert"))).toEqual([false, false]);
});
