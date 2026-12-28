import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Conversation, ServerEvent } from "../../src/shared/contracts";
import { groupContextIdentity, groupContextText } from "../../src/shared/conversation-group-context";
import type { GroupContext, GroupContextDraftResult } from "../../src/shared/conversation-group-context-schemas";
import { MAX_CHAT_MESSAGE_CHARS } from "../../src/shared/diff-review";
import { Composer } from "../../src/renderer/src/components/Composer";
import { GroupContextDialog } from "../../src/renderer/src/components/sidebar/GroupContextDialog";
import type { CommandWithoutId } from "../../src/renderer/src/lib/runtimeCommands";
import { clearPersistedComposerDraft, persistComposerDraft, readComposerDraft } from "../../src/renderer/src/utils/composerDraftPersistence";
import { COMPOSER_PREFILL_EVENT, insertGroupDraft, waitForGroupComposer } from "../../src/renderer/src/utils/composerPrefill";
import { composerProps, deferred, provider } from "./composer-fixtures";
import { conversation, project, renderSidebar, snapshot } from "./sidebar-work-fixtures";

const group = { id: "group-launch", name: "Launch" };
const docs = { ...project, id: "project-docs", name: "Docs", normalizedPath: "/private/docs" };
const first = conversation("design", "Plan private work", new Date(), { group: { ...group, order: 0 }, branch: "feature/search" });
const second = conversation("writing", "Write release notes", new Date(), {
  projectId: docs.id, providerId: "claude", group: { ...group, order: 1 },
});
const source = { conversationId: first.id, projectId: first.projectId };
const anchor = { groupId: group.id, ...source };
const initial = snapshot([first, second], [], [project, docs]);
const pull = "https://github.com/studio/search/pull/42";
const saved: GroupContext = {
  kind: "conversation.group.context",
  group,
  revision: "a".repeat(64),
  brief: "Help readers find recent results.",
  decisions: "Keep private identifiers local.",
  members: [
    { ...groupContextIdentity(first), owner: "Morgan", branch: "feature/ranking", pullRequestUrl: pull },
    { ...groupContextIdentity(second), owner: "", branch: "", pullRequestUrl: "" },
  ],
};

function reply(result: GroupContext | GroupContextDraftResult): ServerEvent {
  return { type: "request.result", requestId: "request", result };
}

function respond(command: CommandWithoutId): Promise<ServerEvent> {
  if (command.type === "conversation.group.context.get") return Promise.resolve(reply(saved));
  if (command.type === "conversation.group.context.save") {
    const { brief, decisions, changes } = command.payload;
    return Promise.resolve(reply({ ...saved, revision: "b".repeat(64), brief, decisions,
      members: saved.members.map((member) => ({ ...member, ...changes.find((entry) => entry.conversationId === member.conversationId) })),
    }));
  }
  if (command.type === "conversation.group.context.draft") {
    const { selection, target } = command.payload;
    return Promise.resolve(reply({ kind: "conversation.group.context.draft", groupId: group.id, target,
      revision: saved.revision, text: groupContextText(saved, selection, (id) => initial.conversations.find((chat) => chat.id === id)?.title)! }));
  }
  throw new Error("Unexpected command");
}

function setup(overrides: Partial<ComponentProps<typeof GroupContextDialog>> = {}) {
  const props = { anchor, snapshot: initial, online: true, send: vi.fn(respond),
    restoreFocus: vi.fn(), onClose: vi.fn(), openDraft: vi.fn(async () => true), ...overrides };
  const view = render(<GroupContextDialog {...props} />);
  return { ...view, props };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const input = (name: string) => screen.getByRole("textbox", { name });
const check = (name: string | RegExp) => screen.getByRole("checkbox", { name });
const fill = (name: string, value: string) => fireEvent.change(input(name), { target: { value } });
const select = (value: string) => fireEvent.change(screen.getByRole("combobox", { name: "Destination chat" }), { target: { value } });
const confirm = () => fireEvent.click(check(/I’ve checked/u));

async function share() {
  fireEvent.click(await screen.findByRole("button", { name: "Use in a chat…" }));
  select(second.id);
  fireEvent.click(check("Brief"));
  confirm();
}

afterEach(() => {
  for (const chat of [first, second]) clearPersistedComposerDraft(chat.id, readComposerDraft(chat.id));
  Reflect.deleteProperty(window, "inertia");
});

describe("Group brief", () => {
  it("loads only on demand through the group menu and restores focus to the heading", async () => {
    const run = vi.fn((_key: string, command: CommandWithoutId) => respond(command));
    renderSidebar([first, second], undefined, [], { projects: [project, docs], groupRun: run });
    expect(run).not.toHaveBeenCalled();
    const heading = screen.getByRole("button", { name: /^Launch, group of 2 chats/u });
    fireEvent.click(button("Group actions for Launch"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Group brief…" }));
    expect(await screen.findByRole("textbox", { name: "Brief" })).toHaveFocus();
    expect(run).toHaveBeenCalledWith("conversation.group.context.get",
      { type: "conversation.group.context.get", payload: anchor }, { passive: true, reportError: false });
    fireEvent.keyDown(input("Brief"), { key: "Escape" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves only edited chats, validates branches and links, and opens an explicit GitHub URL", async () => {
    const openExternal = vi.fn();
    Object.defineProperty(window, "inertia", { configurable: true, value: { openExternal } });
    const { props } = setup();
    await screen.findByDisplayValue(saved.brief);
    fireEvent.click(button("studio/search#42"));
    expect(openExternal).toHaveBeenCalledWith(pull);
    fill("Brief", "Target a March release.");
    fill("Decisions", "Use a staged rollout.");
    fireEvent.click(button(/^Edit Plan private/u));
    expect(input("Owner")).toHaveFocus();
    fill("Owner", "Sam");
    fill("Branch", "../invalid");
    expect(input("Branch")).toHaveAttribute("aria-invalid", "true");
    expect(button("Save changes")).toBeDisabled();
    fireEvent.click(button("Use feature/search from chat"));
    fill("GitHub pull request", "https://github.com@example.com/studio/search/pull/3");
    expect(button("Save changes")).toBeDisabled();
    fireEvent.keyDown(input("GitHub pull request"), { key: "Escape" });
    expect(button(/^Edit Plan private/u)).toHaveFocus();
    expect(screen.getByText("Check chat details")).toBeVisible();
    fireEvent.click(button(/^Edit Plan private/u));
    fill("GitHub pull request", "");
    fireEvent.click(button(/^Done editing Plan private/u));
    fireEvent.click(button("Save changes"));
    expect(await screen.findByText("Saved locally")).toBeVisible();
    expect(props.send).toHaveBeenLastCalledWith({
      type: "conversation.group.context.save", payload: { ...anchor, expectedRevision: saved.revision,
        brief: "Target a March release.", decisions: "Use a staged rollout.",
        changes: [{ ...source, owner: "Sam", branch: first.branch, pullRequestUrl: "" }] },
    });
    expect(screen.getByText("Sam")).toBeVisible();
    expect(screen.queryByRole("button", { name: "studio/search#42" })).toBeNull();
  });

  it("keeps conflicting work until explicit discard and copies only edited fields", async () => {
    const copyText = vi.fn(async () => true);
    Object.defineProperty(window, "inertia", { configurable: true, value: { copyText } });
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockRejectedValueOnce(new Error("Newer brief"))
      .mockResolvedValueOnce(reply({ ...saved, brief: "Revised by another window" }));
    setup({ send });
    await screen.findByDisplayValue(saved.brief);
    fill("Brief", "My unsaved brief");
    fireEvent.click(button("Save changes"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Newer brief");
    expect(input("Brief")).toHaveValue("My unsaved brief");
    fireEvent.click(button("Copy mine"));
    await screen.findByText("Copied");
    expect(copyText).toHaveBeenCalledWith("Brief\nMy unsaved brief");
    fireEvent.click(button("Cancel"));
    expect(button("Keep editing")).toHaveFocus();
    fireEvent.click(button("Keep editing"));
    fireEvent.click(button("Reload"));
    const discard = await screen.findByRole("button", { name: "Discard" });
    expect(send).toHaveBeenCalledTimes(3);
    expect(input("Brief")).toHaveValue("My unsaved brief");
    fireEvent.click(discard);
    expect(await screen.findByDisplayValue("Revised by another window")).toBeVisible();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("keeps local edits across a reload when only the roster metadata and account revision changed", async () => {
    const changed = { ...second, title: "Revised title", branch: "docs/latest", worktreePath: "/docs/latest",
      modelSelection: { ...second.modelSelection, backendConfigurationRevision: second.modelSelection.backendConfigurationRevision + 1 } };
    const fresh: GroupContext = { ...saved, revision: "c".repeat(64),
      members: [{ ...saved.members[1]!, ...groupContextIdentity(changed) }, saved.members[0]!] };
    const updated = { ...fresh, revision: "d".repeat(64), brief: "Local brief", decisions: "Local decision",
      members: [fresh.members[0]!, { ...fresh.members[1]!, owner: "Sam" }] };
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockResolvedValueOnce(reply(fresh))
      .mockResolvedValueOnce(reply(updated));
    const { props, rerender } = setup({ send });
    await screen.findByDisplayValue(saved.brief);
    fill("Brief", updated.brief);
    fill("Decisions", updated.decisions);
    fireEvent.click(button(/^Edit Plan private/u));
    fill("Owner", "Sam");
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, conversations: [first, changed],
      sync: { runtimeGeneration: "reconnected", latestSequence: 1 }, providers: [{ ...provider, accountKind: "ChatGPT account" }] }} />);
    expect(button("Save changes")).toBeDisabled();
    fireEvent.click(button("Reload"));
    await screen.findByText("Reloaded and kept your edits");
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    expect(input("Brief")).toHaveValue(updated.brief);
    expect(input("Decisions")).toHaveValue(updated.decisions);
    expect(input("Owner")).toHaveValue("Sam");
    expect(button(/^Edit Revised title/u)).toBeVisible();
    fireEvent.click(button("Save changes"));
    await screen.findByText("Saved locally");
    expect(send).toHaveBeenLastCalledWith({ type: "conversation.group.context.save", payload: {
      ...anchor, brief: updated.brief, decisions: updated.decisions, expectedRevision: fresh.revision,
      changes: [{ ...source, owner: "Sam", branch: "feature/ranking", pullRequestUrl: pull }],
    } });
  });

  it.each(["assignment", "project"] as const)("asks before replacing drafts after a real %s conflict", async (conflict) => {
    const changed = { ...second, title: "Revised", projectId: conflict === "project" ? project.id : second.projectId };
    const fresh: GroupContext = { ...saved, revision: "c".repeat(64), members: [saved.members[0]!,
      { ...saved.members[1]!, ...groupContextIdentity(changed), owner: conflict === "assignment" ? "Riley" : "" }] };
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockResolvedValueOnce(reply(fresh));
    const { props, rerender } = setup({ send });
    await screen.findByDisplayValue(saved.brief);
    fill("Decisions", "Keep this change");
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, conversations: [first, changed] }} />);
    fireEvent.click(button("Reload"));
    const keep = await screen.findByRole("button", { name: "Keep editing" });
    expect(keep).toHaveFocus();
    fireEvent.click(keep);
    expect(input("Decisions")).toHaveValue("Keep this change");
    expect(button("Copy mine")).toBeEnabled();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("uses a surviving member for reload, save and draft requests when the original chat leaves", async () => {
    const survivor = { groupId: group.id, conversationId: second.id, projectId: second.projectId };
    const fresh: GroupContext = { ...saved, revision: "c".repeat(64), members: [saved.members[1]!] };
    const updated = { ...fresh, revision: "d".repeat(64), brief: "Latest brief" };
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockResolvedValueOnce(reply(fresh))
      .mockResolvedValueOnce(reply(updated)).mockRejectedValueOnce(new Error("Draft rejected"));
    const { props, rerender } = setup({ send });
    await screen.findByDisplayValue(saved.brief);
    fill("Brief", "Before the move");
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, conversations: [second] }} />);
    fireEvent.click(button("Reload"));
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(send).toHaveBeenLastCalledWith({ type: "conversation.group.context.get", payload: survivor });
    fill("Brief", updated.brief);
    fireEvent.click(button("Save changes"));
    await screen.findByText("Saved locally");
    expect(send).toHaveBeenLastCalledWith({ type: "conversation.group.context.save",
      payload: { ...survivor, brief: updated.brief, decisions: saved.decisions, expectedRevision: fresh.revision, changes: [] } });
    await share();
    fireEvent.click(button("Add to draft"));
    await screen.findByText("Draft rejected");
    expect(send).toHaveBeenLastCalledWith({ type: "conversation.group.context.draft",
      payload: expect.objectContaining({ ...survivor, expectedRevision: updated.revision }) });
    expect(props.openDraft).not.toHaveBeenCalled();
  });

  it("keeps unambiguous original labels for copying edits when no chats remain", async () => {
    const copyText = vi.fn(async () => true);
    Object.defineProperty(window, "inertia", { configurable: true, value: { copyText } });
    const state = { ...initial, conversations: [first, second].map((chat) => ({ ...chat, title: "Plan" })) };
    const { props, rerender } = setup({ snapshot: state });
    await screen.findByDisplayValue(saved.brief);
    fireEvent.click(button(/^Edit Plan · Studio/u));
    fill("Owner", "Sam");
    fireEvent.click(button(/^Edit Plan · Docs/u));
    fill("Owner", "Riley");
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, conversations: [] }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("no available chats left");
    expect(button("Save changes")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    fireEvent.click(button("Copy mine"));
    await screen.findByText("Copied");
    expect(copyText).toHaveBeenCalledWith("Plan · Studio · OpenAI\nOwner · Sam\n\nPlan · Docs · Anthropic\nOwner · Riley");
    expect(props.send).toHaveBeenCalledTimes(1);
  });

  it("does not fetch an obsolete anchor if the last member vanishes before the dialog opens", async () => {
    const { props } = setup({ snapshot: { ...initial, conversations: [] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("no available chats left");
    expect(props.send).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    fireEvent.click(button("Close"));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("reports failed link opening separately from validation without suggesting a reload", async () => {
    const opening = deferred<void>();
    Object.defineProperty(window, "inertia", { configurable: true, value: { openExternal: () => opening.promise } });
    setup();
    await screen.findByDisplayValue(saved.brief);
    fireEvent.click(button("studio/search#42"));
    fireEvent.click(button(/^Edit Plan private/u));
    fill("Branch", "../invalid");
    await act(async () => { opening.reject(new Error("Browser unavailable")); });
    expect(screen.getByRole("status")).toHaveTextContent("Couldn’t open this pull request");
    expect(screen.getByRole("alert")).toHaveTextContent("Check the branch name");
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(button("Save changes")).toBeDisabled();
  });

  it("retains edits while offline and rejects a changed membership or account", async () => {
    const { props, rerender } = setup();
    await screen.findByDisplayValue(saved.brief);
    fill("Decisions", "Open work");
    rerender(<GroupContextDialog {...props} online={false} />);
    expect(button("Save changes")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Reconnect");
    const renamed = { ...initial.settings, providerIdentityLabels: { codex: "Other", claude: "Anthropic" } };
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, settings: renamed }} />);
    expect(button("Save changes")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("group or account changed");
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, conversations: [first] }} />);
    expect(input("Decisions")).toHaveValue("Open work");
    expect(button("Save changes")).toBeDisabled();
    expect(props.send).toHaveBeenCalledTimes(1);
  });

  it("resets choices and confirmation on destination changes and disables detached destinations", async () => {
    const { props, rerender } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Use in a chat…" }));
    expect(screen.getByRole("combobox")).toHaveFocus();
    expect(check("Brief")).toBeDisabled();
    select(second.id);
    expect(check("Brief")).not.toBeChecked();
    fireEvent.click(check("Brief"));
    expect(screen.getByText(/This group spans projects.+Docs/u)).toBeVisible();
    expect(button("Add to draft")).toBeDisabled();
    confirm();
    expect(button("Add to draft")).toBeEnabled();
    fireEvent.click(check(/^Owner · Morgan/u));
    expect(check(/I’ve checked/u)).not.toBeChecked();
    const titles = check("Include selected chat titles");
    expect(titles).not.toBeChecked();
    expect(screen.getByLabelText("Text to add")).not.toHaveTextContent(first.title);
    confirm();
    fireEvent.click(titles);
    expect(screen.getByLabelText("Text to add")).toHaveTextContent(first.title);
    expect(screen.getByLabelText("Text to add")).not.toHaveTextContent(second.title);
    expect(check(/I’ve checked/u)).not.toBeChecked();
    expect(button("Add to draft")).toBeDisabled();
    select(first.id);
    expect(check("Brief")).not.toBeChecked();
    expect(check(/^Owner · Morgan/u)).not.toBeChecked();
    expect(screen.queryByLabelText("Text to add")).toBeNull();
    rerender(<GroupContextDialog {...props} detached={new Set([second.id])} />);
    expect(screen.getByRole("option", { name: /Write release notes.+Docs.+Anthropic.+dock first/u })).toBeDisabled();
  });

  it("requires a fresh confirmation after the destination detaches or the runtime disconnects", async () => {
    const { props, rerender } = setup();
    await share();
    rerender(<GroupContextDialog {...props} detached={new Set([second.id])} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Dock the destination chat");
    expect(check(/I’ve checked/u)).toBeDisabled();
    rerender(<GroupContextDialog {...props} />);
    expect(check(/I’ve checked/u)).not.toBeChecked();
    confirm();
    rerender(<GroupContextDialog {...props} online={false} />);
    rerender(<GroupContextDialog {...props} />);
    expect(check(/I’ve checked/u)).not.toBeChecked();
    expect(button("Add to draft")).toBeDisabled();
  });

  it("shows a known native account kind and invalidates confirmation if the account type switches", async () => {
    const { props, rerender } = setup({ snapshot: { ...initial, providers: [{ ...provider, accountKind: "ChatGPT account" }] } });
    fireEvent.click(await screen.findByRole("button", { name: "Use in a chat…" }));
    select(first.id);
    fireEvent.click(check("Brief"));
    expect(check(/I’ve checked/u).closest("label")).toHaveTextContent("ChatGPT account");
    confirm();
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, providers: [{ ...provider, accountKind: "OpenAI API key" }] }} />);
    expect(button("Add to draft")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("group or account changed");
    expect(screen.queryByLabelText("Text to add")).toBeNull();
  });

  it("distinguishes identical project and account labels locally without including them in the draft", async () => {
    const sameName = { ...docs, name: project.name, normalizedPath: "/workspace/beta/studio" };
    const matching = [first, second].map((chat) => ({ ...chat, title: "Plan", modelSelection: {
      ...chat.modelSelection, backendProfileDisplayName: "Team",
    } }));
    const state = snapshot(matching, [], [project, sameName]);
    state.settings.providerIdentityLabels = { codex: "Team", claude: "Team" };
    setup({ snapshot: state });
    await share();
    expect(screen.getByRole("option", { name: /Plan.+apps\/studio.+openai/u })).toBeVisible();
    expect(screen.getByRole("option", { name: /Plan.+beta\/studio.+anthropic/u })).toBeVisible();
    expect(check(/I’ve checked/u).closest("label")).toHaveTextContent("beta/studio");
    expect(screen.getByLabelText("Text to add")).toHaveTextContent(saved.brief);
    expect(screen.getByLabelText("Text to add").textContent).not.toMatch(/Plan|Team|studio|beta|anthropic/u);
  });
});

describe("Group draft handoff", () => {
  const draft: GroupContextDraftResult = {
    kind: "conversation.group.context.draft", groupId: group.id, target: groupContextIdentity(second),
    revision: saved.revision, text: "Group notes (for reference)\n\nBrief\n" + saved.brief,
  };

  it("keeps the active chat, checkbox focus and selected details after a rejected draft", async () => {
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockRejectedValueOnce(new Error("Cannot add these notes"));
    render(<Composer {...composerProps(first)} />);
    fill("Message", "Source work");
    const { props } = setup({ send });
    await share();
    fireEvent.click(check(/^Owner · Morgan/u));
    fireEvent.click(check("Include selected chat titles"));
    confirm();
    fireEvent.click(button("Add to draft"));
    await screen.findByText("Cannot add these notes");
    expect(props.openDraft).not.toHaveBeenCalled();
    expect(input("Message")).toHaveValue("Source work");
    expect(screen.getByRole("combobox", { name: "Destination chat" })).toHaveValue(second.id);
    expect(check(/I’ve checked/u)).not.toBeChecked();
    const decisions = check("Decisions");
    decisions.focus();
    fireEvent.click(decisions);
    expect(decisions).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(check("Brief")).toBeChecked();
    expect(check(/^Owner · Morgan/u)).toBeChecked();
    expect(check("Include selected chat titles")).toBeChecked();
    const branch = check(/^Branch · feature\/ranking/u);
    branch.focus();
    fireEvent.click(branch);
    expect(branch).toHaveFocus();
    expect(check("Include selected chat titles")).toBeChecked();
    expect(screen.getByLabelText("Text to add")).toHaveTextContent(first.title);
    expect(button("Add to draft")).toBeDisabled();
  });

  it.each([
    ["text", { ...draft, text: "Unexpected text" }],
    ["revision", { ...draft, revision: "c".repeat(64) }],
    ["target", { ...draft, target: groupContextIdentity(first) }],
    ["group", { ...draft, groupId: "another" }],
  ] as const)("leaves the active chat unchanged when the draft %s differs from the preview", async (_field, result) => {
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockResolvedValueOnce(reply(result));
    let active = first.id;
    const openDraft = vi.fn(async (target: Conversation) => { active = target.id; return true; });
    setup({ send, openDraft });
    await share();
    fireEvent.click(button("Add to draft"));
    expect(await screen.findByRole("alert")).toHaveTextContent("group or account changed");
    expect(openDraft).not.toHaveBeenCalled();
    expect(active).toBe(first.id);
    expect(button("Add to draft")).toBeDisabled();
  });

  it("rechecks the destination after navigation before inserting a validated draft", async () => {
    const navigating = deferred<boolean>();
    const openDraft = vi.fn(() => navigating.promise);
    render(<Composer {...composerProps(second)} />);
    fill("Message", "Existing");
    const { props, rerender } = setup({ openDraft });
    await share();
    fireEvent.click(button("Add to draft"));
    await waitFor(() => expect(openDraft).toHaveBeenCalledWith(second));
    expect(props.send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "conversation.group.context.draft" }));
    rerender(<GroupContextDialog {...props} detached={new Set([second.id])} />);
    await act(async () => { navigating.resolve(true); });
    expect(input("Message")).toHaveValue("Existing");
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("asks again before including a newly selected chat title and only numbers repeated titles", async () => {
    const state = { ...initial, conversations: [first, second].map((chat) => ({ ...chat, title: "Plan" })) };
    const both = { ...saved, members: [saved.members[0]!, { ...saved.members[1]!, owner: "Riley" }] };
    setup({ snapshot: state, send: vi.fn(respond).mockResolvedValueOnce(reply(both)) });
    fireEvent.click(await screen.findByRole("button", { name: "Use in a chat…" }));
    select(second.id);
    fireEvent.click(check(/^Owner · Morgan/u));
    fireEvent.click(check("Include selected chat titles"));
    expect(screen.getByLabelText("Text to add")).toHaveTextContent("Chat · Plan");
    fireEvent.click(check(/^Owner · Riley/u));
    expect(check("Include selected chat titles")).not.toBeChecked();
    expect(screen.getByLabelText("Text to add")).not.toHaveTextContent("Plan");
    fireEvent.click(check("Include selected chat titles"));
    expect(screen.getByLabelText("Text to add").textContent).toBe(
      "Group notes (for reference)\n\nChat 1 · Plan\nOwner · Morgan\n\nChat 2 · Plan\nOwner · Riley",
    );
  });

  it("appends only the preview after switching chats, preserving both unsent drafts and focus", async () => {
    const send = vi.fn(respond);
    const onSend = vi.fn();
    const broadcast = vi.fn();
    const restoreFocus = vi.fn();
    const before = "  Existing draft  ";
    persistComposerDraft(second.id, before);
    function Workspace() {
      const [chat, setChat] = useState<Conversation>(first);
      const [open, setOpen] = useState(false);
      return <>
        <Composer {...composerProps(chat, { onSend })} />
        <button type="button" onClick={() => setOpen(true)}>Group notes</button>
        {open && <GroupContextDialog anchor={anchor} snapshot={initial} online send={send}
          openDraft={async (target) => { setChat(target); return true; }}
          restoreFocus={restoreFocus} onClose={() => setOpen(false)} />}
      </>;
    }
    render(<Workspace />);
    fill("Message", "Source draft");
    fireEvent.click(button("Group notes"));
    await share();
    fireEvent.click(check(/^Owner · Morgan/u));
    confirm();
    const preview = screen.getByLabelText("Text to add").textContent;
    expect(preview).toBe(draft.text + "\n\nOwner · Morgan");
    expect(check(/I’ve checked/u).closest("label")).toHaveTextContent(/Write release notes.+Docs.+Anthropic/u);
    window.addEventListener(COMPOSER_PREFILL_EVENT, broadcast);
    try {
      fireEvent.click(button("Add to draft"));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(input("Message")).toHaveFocus());
    } finally {
      window.removeEventListener(COMPOSER_PREFILL_EVENT, broadcast);
    }
    expect(input("Message")).toHaveValue(before + "\n\n" + preview);
    expect(readComposerDraft(second.id)).toBe(before + "\n\n" + preview);
    expect(readComposerDraft(first.id)).toBe("Source draft");
    expect(restoreFocus).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(send).toHaveBeenLastCalledWith({
      type: "conversation.group.context.draft", payload: {
        ...anchor, target: groupContextIdentity(second), expectedRevision: saved.revision, confirmedDestination: true,
        selection: { brief: true, decisions: false, members: [{ ...source, fields: ["owner"] }] },
      },
    });
  });

  it("does not deliver text changed in transit or after a profile change while validating", async () => {
    const request = deferred<ServerEvent>();
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved))
      .mockResolvedValueOnce(reply({ ...draft, text: "Unexpected extra details" })).mockReturnValueOnce(request.promise);
    render(<Composer {...composerProps(second)} />);
    fill("Message", "Existing");
    const { props, rerender } = setup({ send });
    await share();
    fireEvent.click(button("Add to draft"));
    expect(await screen.findByRole("alert")).toHaveTextContent("group or account changed");
    expect(input("Message")).toHaveValue("Existing");
    expect(button("Add to draft")).toBeDisabled();
    confirm();
    fireEvent.click(button("Add to draft"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(props.openDraft).not.toHaveBeenCalled();
    const moved = { ...second, projectId: first.projectId };
    rerender(<GroupContextDialog {...props} snapshot={{ ...initial, conversations: [first, moved] }} />);
    await act(async () => { request.resolve(reply(draft)); });
    expect(input("Message")).toHaveValue("Existing");
    expect(props.openDraft).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(button("Add to draft")).toBeDisabled();
  });

  it("cancels a pending validation when the dialog is dismissed", async () => {
    render(<Composer {...composerProps(second)} />);
    const request = deferred<ServerEvent>();
    const send = vi.fn(respond).mockResolvedValueOnce(reply(saved)).mockReturnValueOnce(request.promise);
    const { unmount } = setup({ send });
    await share();
    fireEvent.click(button("Add to draft"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    unmount();
    await act(async () => { request.resolve(reply(draft)); });
    expect(input("Message")).toHaveValue("");
    expect(readComposerDraft(second.id)).toBe("");
  });

  it("rejects a stale, busy or oversized destination without overwriting the composer", async () => {
    const request = new AbortController();
    const waiting = waitForGroupComposer(second.id, request.signal);
    request.abort();
    await expect(waiting).resolves.toBe(false);
    expect(insertGroupDraft(draft)).toBe("unavailable");
    const { rerender } = render(<Composer {...composerProps(second, { sending: true })} />);
    expect(insertGroupDraft(draft)).toBe("busy");
    rerender(<Composer {...composerProps(second)} />);
    expect(insertGroupDraft({ ...draft, groupId: "another" })).toBe("changed");
    expect(insertGroupDraft({ ...draft, target: { ...draft.target, projectId: first.projectId } })).toBe("changed");
    expect(insertGroupDraft({ ...draft, target: { ...draft.target, backendProfileId: "different" } })).toBe("changed");
    const long = "x".repeat(MAX_CHAT_MESSAGE_CHARS - 1);
    fill("Message", long);
    expect(insertGroupDraft(draft)).toBe("too-long");
    expect(input("Message")).toHaveValue(long);
  });
});
