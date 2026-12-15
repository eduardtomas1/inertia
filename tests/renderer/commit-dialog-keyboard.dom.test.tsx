import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/renderer/src/components/lazySurfaceLoaders", () => ({
  prefetchWorkspaceTool: () => undefined,
}));

import type { GitStatusSnapshot } from "@shared/contracts";
import { CommitDialog } from "../../src/renderer/src/components/CommitDialog";
import { WorkspacePanel } from "../../src/renderer/src/components/WorkspacePanel";

const status = {
  branch: "main",
  insertions: 4,
  deletions: 1,
  files: [
    { path: "src/app.ts", staged: false, unstaged: true, untracked: false, insertions: 4, deletions: 1 },
  ],
} as unknown as GitStatusSnapshot;

function renderDialog(onCommit = vi.fn(async () => undefined), onClose = vi.fn()) {
  render(<CommitDialog open repositoryPath="." status={status} diff={{ fingerprint: "empty", files: [] }}
    diffParsing={false} diffError={null} reviewStates={[]} busy={false} onClose={onClose} onCommit={onCommit} />);
  return { onCommit, onClose };
}

describe("commit dialog keyboard", () => {
  it("keeps plain Enter for new lines and an input method composition from committing", async () => {
    const { onCommit } = renderDialog();
    const message = screen.getByRole("textbox", { name: "Commit message" });
    fireEvent.change(message, { target: { value: "変更" } });

    expect(fireEvent.keyDown(message, { key: "Enter" })).toBe(true);
    fireEvent.keyDown(message, { key: "Enter", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(message, { key: "Enter", metaKey: true, isComposing: true });
    expect(onCommit).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(message, { key: "Enter", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith("変更", false, ["src/app.ts"]));
  });

  it("returns focus to an opener that disabled itself while the dialog loaded", async () => {
    // Like the Changes panel's Commit button: it reads "Preparing…" and is disabled while the diff
    // loads, so focus has already left it when the dialog mounts.
    function Opener(): React.JSX.Element {
      const [open, setOpen] = useState(false);
      const opener = useRef<HTMLElement | null>(null);
      return (
        <>
          <button type="button" disabled={open} onClick={(event) => {
            opener.current = event.currentTarget;
            // Chromium moves focus off a button as it becomes disabled; Happy DOM does not, so do it here.
            event.currentTarget.blur();
            setOpen(true);
          }}>Commit</button>
          {open && <CommitDialog open repositoryPath="." status={status} diff={{ fingerprint: "empty", files: [] }}
            diffParsing={false} diffError={null} reviewStates={[]} busy={false} returnFocusRef={opener}
            onClose={() => setOpen(false)} onCommit={vi.fn()} />}
        </>
      );
    }
    render(<Opener />);
    const trigger = screen.getByRole("button", { name: "Commit" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).not.toHaveFocus();
    const message = await screen.findByRole("textbox", { name: "Commit message" });
    await waitFor(() => expect(message).toHaveFocus());

    fireEvent.keyDown(message, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Commit message" })).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("closes only the commit dialog when Escape is pressed inside the Changes sheet", () => {
    const onClose = vi.fn();
    const onClosePanel = vi.fn();
    render(
      <WorkspacePanel surfaces={["changes"]} activeSurface="changes" presentation="sheet" onClosePanel={onClosePanel}
        onActivateSurface={vi.fn()} onOpenSurface={vi.fn()} onCloseSurface={vi.fn()}>
        <CommitDialog open repositoryPath="." status={status} diff={{ fingerprint: "empty", files: [] }}
          diffParsing={false} diffError={null} reviewStates={[]} busy={false} onClose={onClose} onCommit={vi.fn()} />
      </WorkspacePanel>,
    );

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Commit message" }), { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
    expect(onClosePanel).not.toHaveBeenCalled();
  });
});
