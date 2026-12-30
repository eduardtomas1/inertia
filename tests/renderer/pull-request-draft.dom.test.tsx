import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GitDialogs } from "../../src/renderer/src/components/app-layout/GitDialogs";
import { DetachedChatHeader } from "../../src/renderer/src/components/detached/DetachedChatHeader";
import PullRequestDialog from "../../src/renderer/src/components/PullRequestDialog";
import type { CommandRunner } from "../../src/renderer/src/lib/runtimeCommands";
import { PULL_REQUEST_HEAD_MISMATCH, pullRequestBody, type PullRequestDraft } from "../../src/shared/pull-request-draft";
import type { ServerEvent } from "../../src/shared/contracts";

vi.mock("../../src/renderer/src/components/WorkspaceHeader", () => ({
  WorkspaceHeader: ({ onOpenPullRequest }: { onOpenPullRequest: () => void }) =>
    <button type="button" onClick={onOpenPullRequest}>Open detached PR</button>,
}));
vi.mock("../../src/renderer/src/components/workspace-header/PanelLayoutControls", () => ({ PanelLayoutControls: () => null }));
vi.mock("../../src/renderer/src/hooks/useAvailableEditors", () => ({ useEditorPreference: () => ({}) }));

const source = {
  repository: "sample/docs", repositoryId: "R_1", remote: "origin",
  branch: "feature/search", head: "a".repeat(40), baseBranch: "trunk", baseHead: "b".repeat(40),
};
const template = { path: ".github/PULL_REQUEST_TEMPLATE.md", body: "## Verification\n\n- [ ] Search works\n" };
const url = "https://github.com/sample/docs/pull/42";
const link = "https://images.example.com/demo.gif";
const button = (name: string) => screen.getByRole("button", { name });
const textbox = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const type = (name: string, value: string) => fireEvent.change(textbox(name), { target: { value } });
const create = () => button("Create pull request");
const prepared = (draft: PullRequestDraft): ServerEvent => ({
  type: "request.result", requestId: crypto.randomUUID(), result: { kind: "git.pr.prepare", draft },
});

function runtime() {
  const state: PullRequestDraft = { source, template, templateUnavailable: false };
  const openExternal = vi.fn(async () => undefined);
  Object.defineProperty(window, "inertia", { configurable: true, value: { openExternal } });
  const run = vi.fn<CommandRunner>(async (_key, command) => {
    if (command.type === "git.pr.prepare") {
      return prepared({ ...state, template: command.payload.includeTemplate ? state.template : null });
    }
    return { type: "request.result", requestId: crypto.randomUUID(), result: { kind: "external.url", url, label: "PR" } };
  });
  const props = {
    open: true, initialTitle: "Improve search", busy: false,
    projectId: crypto.randomUUID(), conversationId: crypto.randomUUID(),
    repositoryPath: "modules/docs", authorityRef: crypto.randomUUID(), run, onClose: vi.fn(),
  };
  const submissions = () => run.mock.calls.flatMap(([, command]) =>
    command.type === "git.pr.create" ? [command.payload] : []);
  return { state, run, props, openExternal, submissions };
}

function fixture() {
  const setup = runtime();
  return { ...render(<PullRequestDialog {...setup.props} />), ...setup };
}

function holdRequest(run: ReturnType<typeof runtime>["run"]) {
  let resolve!: (event: ServerEvent) => void;
  const pending = new Promise<ServerEvent>((done) => { resolve = done; });
  run.mockImplementationOnce(() => pending);
  return async (event: ServerEvent): Promise<void> => {
    await act(async () => { resolve(event); await pending; });
  };
}

async function addLink(): Promise<void> {
  fireEvent.click(button("Add evidence"));
  fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
  type("Capture link", link);
}

afterEach(() => {
  Reflect.deleteProperty(window, "inertia");
  vi.restoreAllMocks();
});

describe("pull request draft", () => {
  it.each(["main", "detached"])("uses a refreshed %s authority and ignores the earlier preflight without losing edits", async (entry) => {
    const { props, run, state, submissions } = runtime();
    const project = { id: props.projectId, path: "/workspace" };
    const conversation = { id: props.conversationId, title: props.initialTitle };
    const surface = (authorityRef?: string) => {
      const gitStatus = authorityRef ? {
        isRepository: true, authorityRef, branch: source.branch, pullRequest: { forge: "github", remoteName: "origin" },
      } : null;
      if (entry === "main") {
        const options = {
          project, conversation, repository: { gitStatus }, actions: { run },
          dialogs: {
            pullRequestOpen: true, closePullRequest: props.onClose,
            repository: authorityRef ? { repositoryPath: ".", authorityRef } : null,
          },
        } as unknown as ComponentProps<typeof GitDialogs>;
        return <GitDialogs {...options} />;
      }
      const options = {
        project, conversation, run, tools: { gitStatus }, activity: {}, layout: {},
        settings: { keybindings: { "toggle-terminal": "t" } },
      } as unknown as ComponentProps<typeof DetachedChatHeader>;
      return <DetachedChatHeader {...options} />;
    };
    const view = render(surface(props.authorityRef));
    if (entry === "detached") fireEvent.click(button("Open detached PR"));
    const dialog = await screen.findByRole("dialog", { name: "Create GitHub pull request" });
    type("Title", "Preserve my title");
    type("Description", "Work in progress");
    await addLink();
    const finish = holdRequest(run);
    fireEvent.click(create());
    view.rerender(surface());
    expect(create()).toBeDisabled();
    expect(button("Open browser flow")).toBeDisabled();
    expect(screen.getByText(/Waiting for repository status/u)).toBeInTheDocument();
    const fresh = crypto.randomUUID();
    view.rerender(surface(fresh));
    await waitFor(() => expect(create()).toBeEnabled());
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(textbox("Title")).toHaveValue("Preserve my title");
    expect(textbox("Description")).toHaveValue("Work in progress");
    expect(textbox("Capture link")).toHaveValue(link);
    expect(run.mock.calls.at(-1)?.[1]).toMatchObject({
      type: "git.pr.prepare", payload: { authorityRef: fresh, repositoryPath: "." },
    });
    await finish(prepared(state));
    expect(submissions()).toHaveLength(0);
    fireEvent.click(create());
    await waitFor(() => expect(submissions()).toHaveLength(1));
    expect(submissions()[0]).toMatchObject({ authorityRef: fresh, repositoryPath: ".", body: "Work in progress" });
  });

  it("keeps the active capture editable through focus and revision reads while coalescing only repeated focus", async () => {
    const { props, run, state, rerender } = fixture();
    await addLink();
    const input = textbox("Capture link");
    input.focus();
    const finish = holdRequest(run);
    fireEvent.focus(window);
    expect(run).toHaveBeenCalledTimes(2);
    expect(input).toHaveFocus();
    expect(input).toBeEnabled();
    expect(input).not.toHaveAttribute("readonly");
    expect(create()).toBeDisabled();
    type("Capture link", link + "1");
    await finish(prepared(state));
    expect(input).toHaveFocus();
    expect(input).toHaveValue(link + "1");
    fireEvent.focus(window);
    fireEvent.focus(window);
    expect(run).toHaveBeenCalledTimes(2);
    const completeRefresh = holdRequest(run);
    rerender(<PullRequestDialog {...props} revision="pushed" />);
    expect(run).toHaveBeenCalledTimes(3);
    expect(input).toHaveFocus();
    expect(input).toBeEnabled();
    type("Capture link", link + "2");
    await completeRefresh(prepared(state));
    expect(input).toHaveFocus();
    expect(input).toHaveValue(link + "2");
    fireEvent.click(button("Check revision"));
    await waitFor(() => expect(create()).toBeEnabled());
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("pins the first row to the latest observation and drops a superseded read without clearing new rows", async () => {
    const { props, run, state, rerender, submissions } = fixture();
    const toggle = button("Add evidence");
    toggle.focus();
    fireEvent.click(toggle);
    const add = await screen.findByRole("button", { name: "Add link" });
    expect(toggle).toHaveFocus();
    state.source = { ...source, head: "c".repeat(40) };
    await act(async () => { fireEvent.focus(window); });
    expect(screen.getByText(/feature\/search cccccccc/u)).toBeInTheDocument();
    const finish = holdRequest(run);
    rerender(<PullRequestDialog {...props} revision="one" />);
    expect(add).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(add);
    expect(screen.queryByRole("textbox", { name: "Capture link" })).toBeNull();
    state.source = { ...source, head: "d".repeat(40) };
    rerender(<PullRequestDialog {...props} revision="two" />);
    await screen.findByText(/feature\/search dddddddd/u);
    fireEvent.click(add);
    type("Capture link", link);
    await finish(prepared({ ...state, source }));
    expect(textbox("Capture link")).toHaveValue(link);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(create());
    await waitFor(() => expect(submissions()).toHaveLength(1));
    expect(submissions()[0].evidence?.source).toEqual(state.source);
  });

  it("keeps a blank new row quiet and blocks creating until it is filled or removed", async () => {
    fixture();
    fireEvent.click(button("Add evidence"));
    fireEvent.click(await screen.findByRole("button", { name: "Add link" }));
    expect(textbox("Capture link")).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(create()).toBeDisabled();
    fireEvent.click(button("Remove capture 1"));
    expect(button("Add link")).toHaveFocus();
    fireEvent.click(button("Add measurement"));
    expect(textbox("Measurement name")).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(create()).toBeDisabled();
    fireEvent.click(button("Remove measurement 1"));
    expect(button("Add measurement")).toHaveFocus();
    expect(create()).toBeEnabled();
  });

  it("only requests an explicitly chosen template, preserves selected and typed text and supports editing it", async () => {
    const { run, props, container } = fixture();
    expect(container.querySelector(".pull-request-shell")).toBeNull();
    expect(screen.getByRole("dialog").parentElement?.parentElement).toBe(document.body);
    type("Description", "User summary\nUser detail");
    const editor = textbox("Description");
    editor.setSelectionRange(12, 17);
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(button("Insert template"));
    await screen.findByText(/PULL_REQUEST_TEMPLATE\.md from trunk/u);
    expect(run).toHaveBeenCalledWith("git.pr.prepare", {
      type: "git.pr.prepare",
      payload: {
        projectId: props.projectId, conversationId: props.conversationId, repositoryPath: props.repositoryPath,
        authorityRef: props.authorityRef, includeTemplate: true,
      },
    }, { passive: true, reportError: false });
    expect(editor.value).toBe("User summary\n\n## Verification\n\n- [ ] Search works\n\nUser detail");
    expect(screen.queryByRole("button", { name: "Insert template" })).toBeNull();
    type("Description", editor.value.replace("[ ]", "[x]"));
    fireEvent.click(button("Preview"));
    expect(textbox("Final description").value).toContain("[x] Search works");
    fireEvent.click(button("Write"));
    expect(textbox("Description").value.match(/## Verification/gu)).toHaveLength(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("submits a template as editable text without an evidence preflight after removing links = %s", async (removeLink) => {
    const { props, state, run, submissions, rerender } = fixture();
    fireEvent.click(button("Insert template"));
    const note = await screen.findByText(/PULL_REQUEST_TEMPLATE\.md from trunk · bbbbbbbb/u);
    type("Description", "Manually edited template");
    fireEvent.focus(window);
    rerender(<PullRequestDialog {...props} revision="updated" />);
    expect(run).toHaveBeenCalledTimes(1);
    if (removeLink) {
      await addLink();
      fireEvent.click(button("Remove capture 1"));
      state.source = { ...source, head: "c".repeat(40), baseHead: "d".repeat(40) };
      fireEvent.click(button("Check revision"));
      await screen.findByText(/feature\/search cccccccc/u);
    }
    expect(note).toBeInTheDocument();
    expect(note).toHaveTextContent("trunk · bbbbbbbb");
    expect(screen.queryByRole("alert")).toBeNull();
    const before = run.mock.calls.length;
    fireEvent.click(create());
    await waitFor(() => expect(submissions()).toHaveLength(1));
    expect(run.mock.calls).toHaveLength(before + 1);
    expect(submissions()[0]).not.toHaveProperty("evidence");
    expect(submissions()[0].body).toBe("Manually edited template");
  });

  it("preserves focus through Check revision, stale Create, Keep and Remove evidence", async () => {
    const { state, run, submissions } = fixture();
    await addLink();
    const check = button("Check revision");
    check.focus();
    const checked = holdRequest(run);
    fireEvent.click(check);
    expect(check).toHaveFocus();
    expect(check).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(check);
    expect(run).toHaveBeenCalledTimes(2);
    await checked(prepared(state));
    expect(check).toHaveFocus();
    const stale = holdRequest(run);
    create().focus();
    fireEvent.click(create());
    expect(create()).toHaveFocus();
    expect(create()).toHaveAttribute("aria-disabled", "true");
    state.source = { ...source, head: "c".repeat(40) };
    await stale(prepared(state));
    expect(button("Keep")).toHaveFocus();
    expect(create()).toBeDisabled();
    expect(submissions()).toHaveLength(0);
    fireEvent.click(button("Keep"));
    expect(check).toHaveFocus();
    button("Remove evidence").focus();
    fireEvent.click(button("Remove evidence"));
    expect(check).toHaveFocus();
    expect(create()).toBeEnabled();
  });

  it.each([
    ["GitHub CLI is not installed or could not be started.", "GitHub CLI is not installed or could not be started."],
    ["gh is not installed or could not be started.", "GitHub CLI is not installed or could not be started."],
    ["The GitHub repository moved. Update the remote and check the revision again.",
      "The GitHub repository moved. Update the remote and check the revision again."],
    ["This filesystem authorization expired or no longer matches the request. Refresh and try again.",
      "Repository access has changed. Copy your draft, refresh Changes and reopen the form."],
  ])("shows an actionable safe message for %s", async (message, expected) => {
    const { run } = fixture();
    run.mockRejectedValueOnce(new Error(message + " private CLI output"));
    fireEvent.click(button("Add evidence"));
    expect((await screen.findByRole("alert")).textContent).toBe(expected);
    expect(create()).toBeEnabled();
    expect(button("Open browser flow")).toBeEnabled();
  });

  it.each(["Create pull request", "Open browser flow"])("ignores an old %s response after the draft is replaced", async (action) => {
    const { props, run, rerender, openExternal } = fixture();
    const finish = holdRequest(run);
    fireEvent.click(button(action));
    expect(run).toHaveBeenCalledTimes(1);
    rerender(<PullRequestDialog {...props} conversationId={crypto.randomUUID()} initialTitle="New draft" />);
    const editor = textbox("Description");
    editor.focus();
    await finish({ type: "request.result", requestId: crypto.randomUUID(), result: { kind: "external.url", url, label: "PR" } });
    expect(openExternal).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(textbox("Title")).toHaveValue("New draft");
    expect(editor).toHaveFocus();
  });

  it.each(["Create pull request", "Open browser flow"])("does not close a replacement during an in-flight browser launch from %s", async (action) => {
    const { props, rerender, openExternal } = fixture();
    let finish!: () => void;
    openExternal.mockImplementationOnce(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    fireEvent.click(button(action));
    await waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    rerender(<PullRequestDialog {...props} repositoryPath="modules/other" initialTitle="Another repository" />);
    const editor = textbox("Description");
    editor.focus();
    await act(async () => { finish(); });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(editor).toHaveFocus();
    expect(textbox("Title")).toHaveValue("Another repository");
  });

  it("invalidates a root draft when the actual branch changes", async () => {
    const { props, run, rerender } = fixture();
    rerender(<PullRequestDialog {...props} repositoryPath="." target="feature/search" />);
    type("Description", "This belongs to search");
    const finish = holdRequest(run);
    fireEvent.click(button("Insert template"));
    rerender(<PullRequestDialog {...props} repositoryPath="." target="feature/profile" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(props.onClose).toHaveBeenCalledOnce();
    await finish(prepared({ source, template, templateUnavailable: false }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(run).toHaveBeenCalledOnce();
  });

  it("previews the complete Markdown without remote loads and submits it once with measured values", async () => {
    const { run, openExternal, submissions, props } = fixture();
    const fetch = vi.spyOn(window, "fetch").mockRejectedValue(new Error("No fetch"));
    type("Description", "My text\n\n![Example](https://images.example.com/a.png)");
    await addLink();
    fireEvent.change(screen.getByRole("combobox", { name: "Capture type" }), { target: { value: "GIF" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Revision" }), { target: { value: "Before" } });
    fireEvent.click(button("Add measurement"));
    type("Measurement name", "Search index");
    type("Before", "85.50");
    type("After", "73.12");
    type("Unit", "KiB");
    expect(screen.getByText("Links are published with the PR. Local files are not uploaded.")).toBeInTheDocument();
    fireEvent.click(button("Preview"));
    const preview = textbox("Final description").value;
    expect(preview).toContain("My text");
    expect(preview).toContain(`- Before GIF · <${link}>`);
    expect(preview).toContain("| Search index | 85.50 | 73.12 | KiB |");
    expect(textbox("Final description")).toHaveAttribute("readonly");
    expect(screen.getByRole("dialog").querySelector("img, a, iframe, video, input[type=file]")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
    fireEvent.click(button("Write"));
    expect(textbox("Description").value).not.toContain("## Evidence");
    fireEvent.click(button("Preview"));
    expect(textbox("Final description")).toHaveValue(preview);
    fireEvent.click(create());
    fireEvent.click(create());
    await waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    expect(openExternal).toHaveBeenCalledWith(url);
    expect(submissions()).toHaveLength(1);
    const [submission] = submissions();
    expect(submission).toMatchObject({
      projectId: props.projectId, conversationId: props.conversationId, authorityRef: props.authorityRef,
      repositoryPath: props.repositoryPath, draft: true, evidence: { source },
    });
    expect(pullRequestBody(submission.body, submission.evidence)).toBe(preview);
    expect(run.mock.calls.map(([key]) => key)).toEqual(["git.pr.prepare", "git.pr.prepare", "git.pr.create"]);
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("blocks private links, duplicate links, incomplete measurements and oversized bodies until corrected", async () => {
    const { submissions } = fixture();
    await addLink();
    type("Capture link", "file:///private.mov");
    expect(screen.getByRole("alert")).toHaveTextContent("permanent public HTTPS");
    expect(create()).toBeDisabled();
    expect(button("Preview")).toBeDisabled();
    type("Capture link", link);
    fireEvent.click(button("Add link"));
    fireEvent.change(within(screen.getByRole("group", { name: "Capture 2" })).getByRole("textbox"), { target: { value: link } });
    expect(create()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("only once");
    fireEvent.click(button("Remove capture 2"));
    fireEvent.click(button("Add measurement"));
    type("Measurement name", "Time");
    type("Before", "10");
    type("After", "20");
    expect(create()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("unit");
    type("Unit", "ms");
    expect(create()).toBeEnabled();
    type("Description", "é".repeat(32768));
    expect(create()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("64 KiB");
    type("Description", "Keep this");
    fireEvent.click(button("Remove measurement 1"));
    fireEvent.click(button("Remove capture 1"));
    fireEvent.click(button("Preview"));
    expect(textbox("Final description")).toHaveValue("Keep this");
    expect(submissions()).toHaveLength(0);
  });

  it("stops a stale submit, requires a new decision after each push and keeps the original revision visible", async () => {
    const { state, submissions } = fixture();
    type("Description", "Keep my notes");
    await addLink();
    state.source = { ...source, head: "c".repeat(40) };
    fireEvent.click(create());
    expect(await screen.findByRole("alert")).toHaveTextContent("Captured at aaaaaaaa. The branch is now cccccccc.");
    expect(create()).toBeDisabled();
    expect(submissions()).toHaveLength(0);
    fireEvent.click(button("Keep"));
    expect(create()).toBeEnabled();
    fireEvent.click(button("Preview"));
    expect(textbox("Final description").value).toContain(source.head);
    expect(textbox("Final description").value).toContain(state.source.head);
    expect(textbox("Final description").value).toContain("Earlier evidence");
    state.source = { ...source, head: "d".repeat(40) };
    fireEvent.click(create());
    expect(await screen.findByRole("alert")).toHaveTextContent("now dddddddd");
    expect(submissions()).toHaveLength(0);
    fireEvent.click(button("Remove evidence"));
    expect(textbox("Final description")).toHaveValue("Keep my notes");
    expect(create()).toBeEnabled();
  });

  it("rechecks a changed status without discarding edited fields and sends kept evidence only for the reviewed head", async () => {
    const { state, props, rerender, submissions } = fixture();
    type("Title", "Custom title");
    type("Description", "Manual");
    await addLink();
    state.source = { ...source, baseHead: "d".repeat(40) };
    rerender(<PullRequestDialog {...props} revision="updated" initialTitle="Auto title" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("base moved from bbbbbbbb to dddddddd");
    expect(textbox("Title")).toHaveValue("Custom title");
    expect(textbox("Description")).toHaveValue("Manual");
    fireEvent.click(button("Keep"));
    fireEvent.click(create());
    await waitFor(() => expect(submissions()).toHaveLength(1));
    expect(submissions()[0].evidence).toMatchObject({ source, reviewedSource: state.source });
  });

  it("explains an out-of-sync push without displaying raw CLI details", async () => {
    const { state, run, submissions } = fixture();
    await addLink();
    run.mockRejectedValueOnce(new Error(`${PULL_REQUEST_HEAD_MISMATCH} private details`));
    fireEvent.click(create());
    expect(await screen.findByRole("alert")).toHaveTextContent(PULL_REQUEST_HEAD_MISMATCH);
    expect(screen.getByRole("alert")).not.toHaveTextContent("private details");
    expect(submissions()).toHaveLength(0);
    expect(create()).toBeDisabled();
    state.source = { ...source, head: "c".repeat(40) };
    fireEvent.click(button("Check revision"));
    fireEvent.click(await screen.findByRole("button", { name: "Keep" }));
    state.source = source;
    fireEvent.click(button("Check revision"));
    expect(await screen.findByRole("alert")).toHaveTextContent("returned to the original revisions");
    fireEvent.click(button("Keep"));
    expect(textbox("Capture link")).toBeEnabled();
    fireEvent.click(button("Preview"));
    expect(textbox("Final description").value).not.toContain("Earlier evidence");
  });

  it("does not keep an unfinished measurement against a changed revision", async () => {
    const { state } = fixture();
    type("Description", "Manually written");
    await addLink();
    fireEvent.click(button("Add measurement"));
    state.source = { ...source, head: "c".repeat(40) };
    fireEvent.click(button("Check revision"));
    expect(await screen.findByRole("button", { name: "Keep" })).toBeDisabled();
    expect(create()).toBeDisabled();
    fireEvent.click(button("Remove evidence"));
    expect(textbox("Description")).toHaveValue("Manually written");
    expect(create()).toBeEnabled();
  });

  it("does not retarget evidence on a same-branch repository swap, even at the same commit", async () => {
    const { state, submissions } = fixture();
    await addLink();
    state.source = { ...source, repositoryId: "R_replaced" };
    fireEvent.click(button("Check revision"));
    expect(await screen.findByRole("alert")).toHaveTextContent("repository or branch changed");
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
    expect(create()).toBeDisabled();
    expect(submissions()).toHaveLength(0);
  });

  it("never carries draft text or a pending template across conversations", async () => {
    const { props, run, rerender } = fixture();
    let finish!: (result: ServerEvent) => void;
    run.mockImplementationOnce(async () => await new Promise((resolve) => { finish = resolve; }));
    type("Description", "Private notes");
    fireEvent.click(button("Insert template"));
    rerender(<PullRequestDialog {...props} conversationId={crypto.randomUUID()} initialTitle="Another chat" />);
    await act(async () => finish(prepared({ source, template, templateUnavailable: false })));
    expect(textbox("Description")).toHaveValue("");
    expect(textbox("Title")).toHaveValue("Another chat");
    expect(create()).toBeEnabled();
  });

  it("preserves edits made while a template loads, handles missing and oversized files without overwrites", async () => {
    const { run, state } = fixture();
    let finish!: (result: ServerEvent) => void;
    run.mockImplementationOnce(async () => await new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(button("Insert template"));
    type("Description", "In progress");
    await act(async () => finish(prepared({ source, template: null, templateUnavailable: true })));
    expect(textbox("Description")).toHaveValue("In progress");
    expect(screen.getByRole("status")).toHaveTextContent("template is unavailable");
    type("Description", "a".repeat(65535));
    fireEvent.click(button("Insert template"));
    await screen.findByText(/template would exceed/u);
    expect(textbox("Description").value.length).toBe(65535);
    state.template = null;
    button("Insert template").focus();
    fireEvent.click(button("Insert template"));
    await screen.findByText(/No project template found on trunk/u);
    expect(screen.queryByRole("button", { name: "Insert template" })).toBeNull();
    expect(textbox("Description")).toHaveFocus();
    expect(create()).toBeEnabled();
  });

  it("requires another successful read after failure and keeps the description editable", async () => {
    const { run, submissions } = fixture();
    await addLink();
    run.mockRejectedValueOnce(new Error("private CLI output"));
    fireEvent.click(create());
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify");
    expect(screen.queryByText("private CLI output")).toBeNull();
    expect(create()).toBeDisabled();
    expect(submissions()).toHaveLength(0);
    type("Description", "Still editing");
    fireEvent.click(button("Check revision"));
    await waitFor(() => expect(create()).toBeEnabled());
    expect(textbox("Description")).toHaveValue("Still editing");
  });

  it("confirms before discarding edits, supports Escape to resume and leaves browser fallback drafts private", async () => {
    const { props, openExternal, run } = fixture();
    type("Description", "Deliberate draft");
    fireEvent.click(button("Open browser flow"));
    await waitFor(() => expect(openExternal).toHaveBeenCalledOnce());
    expect(JSON.stringify(run.mock.calls[0])).not.toContain("Deliberate draft");
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(button("Keep editing")).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(textbox("Description")).toHaveValue("Deliberate draft");
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
    fireEvent.click(button("Discard draft"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("keeps the Bitbucket browser-only dialog free of template and evidence reads", async () => {
    const { props, rerender, run } = fixture();
    rerender(<PullRequestDialog {...props} forge="bitbucket" />);
    expect(screen.queryByRole("button", { name: "Add evidence" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Insert template" })).toBeNull();
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(button("Open in Bitbucket"));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(run.mock.calls.map(([key]) => key)).toEqual(["git.pr.open"]);
  });
});
