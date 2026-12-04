import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WorkspaceChangesPanel } from "../../src/renderer/src/components/WorkspaceChangesPanel";
import { SelectionReviewAnswerCard } from "../../src/renderer/src/components/SelectionReviewAnswerCard";
import type { ChangedFile, ServerEvent, WorkspaceGitSnapshot } from "../../src/shared/contracts";

function changedFile(path: string): ChangedFile {
  return {
    path,
    status: "modified",
    insertions: 2,
    deletions: 1,
    untracked: false,
    staged: false,
    unstaged: true,
    indexStatus: ".",
    worktreeStatus: "M",
  };
}

const patch = ["diff --git a/README.md b/README.md", "--- a/README.md", "+++ b/README.md", "@@ -1 +1 @@", "-before", "+after", ""].join("\n");

function repository(repositoryPath: string): WorkspaceGitSnapshot["repositories"][number] {
  return {
    repositoryPath,
    state: "ready",
    error: null,
    branch: "main",
    upstream: "origin/main",
    ahead: 0,
    behind: 0,
    hasRemote: true,
    authorityRef: "authority",
    files: [changedFile("README.md")],
    insertions: 2,
    deletions: 1,
    clean: false,
    truncated: false,
  } as WorkspaceGitSnapshot["repositories"][number];
}

function snapshotWith(...paths: string[]): WorkspaceGitSnapshot {
  return {
    repositories: paths.map(repository),
    files: paths.length,
    insertions: 2,
    deletions: 1,
    scannedDirectories: 1,
    skippedDirectories: 0,
    discoveredRepositories: paths.length,
    repositoryLimit: 64,
    partial: false,
    truncated: false,
    issues: [],
  };
}

async function renderPanel(snapshot: WorkspaceGitSnapshot): Promise<void> {
  await act(async () => {
    render(
      <WorkspaceChangesPanel
        projectName="Inertia"
        projectId="11111111-1111-4111-8111-111111111111"
        conversationId="22222222-2222-4222-8222-222222222222"
        snapshot={snapshot}
        summary={null}
        onRefresh={vi.fn()}
        run={vi.fn(async (): Promise<ServerEvent> => ({ type: "request.ok", requestId: "request" }) as ServerEvent)}
        onLoadRepositoryDiff={vi.fn(async (repositoryPath: string) => ({ repositoryPath, patch, truncated: false, files: [changedFile("README.md")] }))}
        onOpenWorkspaceFile={vi.fn()}
        onAsk={vi.fn(async () => undefined)}
        onRequestRevision={vi.fn(async () => undefined)}
        onRevert={vi.fn(async () => undefined)}
        onSetReviewState={vi.fn(async () => undefined)}
        onCreateNote={vi.fn(async () => undefined)}
        onUpdateNote={vi.fn(async () => undefined)}
        onDeleteNote={vi.fn(async () => undefined)}
        onAddTextToPrompt={vi.fn()}
        onAddToPrompt={vi.fn()}
      />,
    );
  });
}

describe("changes panel chrome", () => {
  it("states the file count once, without a repeated title, icon or progress bar", async () => {
    await renderPanel(snapshotWith("."));
    await screen.findByRole("button", { name: "+ after" });
    const toolbar = document.querySelector(".changes-panel > .panel-toolbar")!;
    expect(within(toolbar as HTMLElement).getByRole("heading", { name: "Changes" })).toHaveClass("visually-hidden");
    expect(toolbar.querySelector(".panel-heading > svg")).toBeNull();
    expect(document.querySelector("progress")).toBeNull();
    expect(document.querySelector(".diff-review-toolbar")).toBeNull();
    expect(within(toolbar as HTMLElement).getByRole("button", { name: "0 of 1 hunks reviewed" })).toHaveTextContent("0/1 reviewed");
    expect(toolbar.querySelector(".changes-toolbar-count")).toHaveTextContent(/^\d+ files?$/u);
    expect(toolbar.querySelectorAll(":scope > *")).toHaveLength(2);
  });

  it("keeps hints in tooltips instead of native titles on the Git row and file rows", async () => {
    await renderPanel(snapshotWith("."));
    await screen.findByRole("button", { name: "+ after" });
    const actions = screen.getByLabelText("Actions for Inertia");
    for (const button of within(actions).getAllByRole("button")) expect(button).not.toHaveAttribute("title");
    expect(within(actions).getByRole("button", { name: "Fetch" })).toHaveAccessibleDescription("Refresh remote branches while preserving local changes");
    expect(document.querySelectorAll(".change-file-status[title]")).toHaveLength(0);
    const branch = document.querySelector<HTMLElement>(".workspace-repository-scope-branch")!;
    expect(branch).not.toHaveAttribute("title");
    expect(branch.querySelector("[title]")).toBeNull();
    const status = document.querySelector<HTMLElement>(".change-file-status")!;
    fireEvent.pointerEnter(status, { pointerType: "mouse" });
    await waitFor(() => expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(status.nextElementSibling!.textContent!));
    fireEvent.pointerLeave(status, { pointerType: "mouse" });
    expect((await within(actions).findByRole("button", { name: "Confidence" })).querySelector(".lucide-shield-check")).not.toBeNull();
  });

  it("explains a nested repository through a described control and drops the kicker from the compact picker", async () => {
    await renderPanel(snapshotWith(".", "modules/alpha"));
    await screen.findByRole("button", { name: "+ after" });
    expect(document.querySelector(".changes-file-picker > span")).toBeNull();
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Repository scope" }), { target: { value: "modules/alpha" } });
    });
    const boundary = await screen.findByRole("button", { name: "Nested repo" });
    expect(boundary).not.toHaveAttribute("title");
    expect(boundary).toHaveAccessibleDescription(/Agent summaries and revisions remain available only for the project-root repository/u);
  });
});

describe("single toolbar and adaptive layout", () => {
  it("folds the single repository row to its branch and actions, and keeps the full row for several repositories", async () => {
    await renderPanel(snapshotWith("."));
    await screen.findByRole("button", { name: "+ after" });
    const scope = screen.getByLabelText("Git repository scope");
    expect(scope).toHaveAttribute("data-single-repository", "true");
    expect(scope.querySelector(".workspace-repository-scope-status")).toBeNull();
    expect(scope.querySelector(".workspace-repository-scope-stats")).toBeNull();
    expect(scope.querySelector(".workspace-repository-scope-leading > svg")).toBeNull();
    expect(within(scope).getByText("Inertia")).toHaveClass("visually-hidden");
    expect(scope.querySelector(".workspace-repository-scope-branch")).toHaveTextContent("main");
    expect(screen.getByLabelText("Actions for Inertia")).toBeInTheDocument();
  });

  it("keeps the repository status and totals when the scope switches between several repositories", async () => {
    await renderPanel(snapshotWith(".", "modules/alpha"));
    await screen.findByRole("button", { name: "+ after" });
    const scope = screen.getByLabelText("Git repository scope");
    expect(scope).not.toHaveAttribute("data-single-repository");
    expect(scope.querySelector(".workspace-repository-scope-status")).toHaveTextContent("1 file");
    expect(document.querySelector(".changes-toolbar-count")).toHaveTextContent("2 files in 2 repositories");
  });

  it("expands the selected repository file inline below 640 pixels and collapses it from a separate toggle", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
      x: 0, y: 0, width: 520, height: 600, top: 0, left: 0, right: 520, bottom: 600, toJSON: () => ({}),
    }));
    await renderPanel(snapshotWith("."));
    const list = await screen.findByRole("navigation", { name: "Git repositories and changed files" });
    expect(list).toHaveClass("is-accordion");
    const row = list.querySelector<HTMLElement>(".workspace-repository-file")!;
    expect(row).not.toHaveAttribute("aria-expanded");
    const toggle = await within(list).findByRole("button", { name: /^Collapse /u, expanded: true });
    const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(body).toHaveClass("changes-diff");
    expect(list).not.toContainElement(body);
    expect(await within(body).findByRole("button", { name: "+ after" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /^Diff layout/u })).toBeNull();
    fireEvent.click(row);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(body).toHaveAttribute("hidden");
    fireEvent.click(row);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(body).not.toHaveAttribute("hidden");
    vi.restoreAllMocks();
  });
});

describe("files outside the project folder", () => {
  it("keeps the open label and explains why the action is unavailable", async () => {
    const snapshot = snapshotWith(".");
    snapshot.repositories[0] = { ...snapshot.repositories[0]!, workspacePrefix: "app" } as typeof snapshot.repositories[number];
    await renderPanel(snapshot);
    const open = await screen.findByRole("button", { name: /^Open README\.md from /u });
    expect(open).toBeDisabled();
    expect(open).not.toHaveAttribute("title");
    expect(open).toHaveAccessibleDescription("This file is outside the project folder.");
  });
});

describe("selection review answer", () => {
  it("labels the answer without an accent icon", () => {
    render(<SelectionReviewAnswerCard answer={{
      repositoryPath: ".",
      fingerprint: "f",
      filePath: "README.md",
      hunkId: "h",
      question: "Why?",
      answer: "Because.",
      selectedLineCount: 1,
      modelSelection: { backendProfileDisplayName: "Codex", modelId: "gpt", alias: null },
    } as unknown as Parameters<typeof SelectionReviewAnswerCard>[0]["answer"]} />);
    const card = screen.getByRole("complementary", { name: "Agent answer about selected lines" });
    expect(card.querySelector("header svg")).toBeNull();
  });
});
