# Changelog

The useful changes in each Inertia release, in plain language.

## 0.0.98 — 2026-12-30

Watchers can catch mistakes while an agent is still working. A group can
share a brief, a team can review the same diff, and a chat can follow its
pull request through review.

### Watchers and chat groups

- Choose **Live** to let a watcher send findings during a turn. When the main
  agent cannot accept a note mid-turn, the note waits for the next turn.
  Existing watchers keep their delivery settings.
- **Review the last turn** works while a turn is running. The dock shows what
  the watcher saw and which findings it sent, queued or marked as resolved.
- Open **Group brief** to record decisions and assign an owner, branch or
  pull request to each chat. Pick what to share, check the destination and
  preview the text before adding it to a draft.

### Review and Git

- Save a team of up to six reviewers. Check the files each reviewer will
  receive, compare their reports and turn selected findings into a draft.
  A changed diff needs a fresh review.
- Insert the repository’s pull request template, add links to screenshots
  and recordings, include before and after measurements and preview the
  result. Check whether the branches moved before publishing.
- **Confidence** separates GitHub’s required checks from stricter local
  checks. **Follow this PR** brings new check failures, requested changes,
  unresolved review threads and merge conflicts into **Needs you**.
- Choose a trusted project action to prepare new worktrees. If setup fails,
  the worktree and chat stay available for a retry.

### On the desktop

- The sidebar starts a little narrower, with taller chat rows. Every chat
  shows its current provider again, including chats in groups.
- On Windows and macOS, turn on **Computer use** for a project to let an
  agent use desktop apps. In Supervised mode, review what the agent wants
  to see or control before granting access for the turn.
- Dictate a draft offline after downloading a speech model. Edit the
  transcript before sending or press Escape to discard a recording.
  On Windows, dictation requires the x64 build.
- Preview a prompt and its reply from the index on the left of a chat.
  Select a mark to jump to that turn.
- Pick from nine new 3D mascots. Pin a chat to the bubble, or choose
  **Status only** to keep names and messages out of sight.
- The **What’s new** window shows this update and 0.0.97 together. Reopen
  it from Search to explore either version.

### Reliability

- Queued messages wait for active reviews. **Send now** tells you when a
  review is in progress so you can retry after it finishes.
- When a watcher pauses after a usage limit or a blocked write, it withdraws
  pending automatic notes. The dock flags unread notes that were blocked,
  removed or still unconfirmed when you stopped the turn.
- Split panes share one speech model download. The update tour waits
  until the download or recording finishes.
- The project actions menu stays open when Git finishes loading, even
  when the header needs to move its buttons into the overflow menu.
- An OpenCode check that could hang at launch no longer blocks **Restart
  to update** or keeps OpenCode unavailable. This affected Linux updates.
- Updated provider SDKs and dependencies, fixed privacy mask placement in
  cropped screenshots and stopped stalled OpenCode readers on cancellation.
- When a window you share for **Computer use** is minimized or loses focus
  during an approval, the chat reports that the window changed instead of
  sometimes saying computer use is unavailable.
- Release checks can recover when a hosted runner never picks up a job.
- Patch the js-yaml library used by the app updater to 4.3.3, addressing a
  newly reported security advisory.

## 0.0.97 — 2026-12-27

A sidebar sorted by what needs you, chat groups, profiles, one place for
what a chat needs, a calmer Settings, a one-time tour of what changed, and
current provider support.

### Sidebar

- Open chats are listed under Needs you, Idle and Working, and move between them
  as their state changes. The day headings, the separate No project area and
  the Working shelf with its setting are gone. Chats without a project are
  listed with the others as Chat folder.
- Each chat takes two short lines. A dot marks a chat that waits on you, has
  finished or is working, and a waiting chat shows the command or question
  under its title. About three more chats fit in the same space.
- New chat and Search sit in two rows at the top, and every chat shows its
  project.
- Select several chats with Command-click (Ctrl-click on Windows and Linux),
  Shift-click or Shift+Space, then pin, settle, reopen, snooze or group them
  together, or drag them all at once. One Undo puts them all back.
- Settling a chat ends its snooze, and Undo brings the snooze back.
- Rows no longer shift slightly the first time you fold a group after launch,
  and a row that turns back mid-move continues from where it is.
- The open chat stays readable when the system uses forced colours.

### Chat groups

- Keep related chats together under one collapsible heading, even when they
  belong to different projects. A collapsed group still shows the most urgent
  state inside it, and the group moves to Needs you when one of its chats does.
- Drag a chat into a group, reorder it inside the group, or drag it back out.
  Chats you hold over a group stay in it while you point at any of its rows.
  The chat's menu, the chat header and Search everything offer the same, and
  Alt+Up and Alt+Down move a chat within its group.
- Settle, snooze, reopen, pin or ungroup a whole group, with one Undo for all of
  it. Undo also covers adding, moving and removing a chat and renaming a group.
  The heading reads "2 of 5" when a profile, project or search hides some
  of its chats.
- A fork, or a chat an agent starts, joins the group of the chat it came from
  when that chat has one. Agents can also organize groups when you ask.
- Rename, snooze or wake a chat's group from Search everything.
- Recovery files include your groups and profiles. Files from earlier versions
  still import; earlier versions cannot read the new files.

### Profiles

- Save a named, coloured set of projects and switch between them from a row at
  the bottom of the sidebar. The list, its counts, Tasks and Schedules follow
  the profile you are in, and a project you add while a profile is showing
  joins it.
- A new chat starts in a project of the profile you are in. A search there says
  when there are matches outside it and can search all projects.
- A dot on a profile tells you its chats need you, failed, are working or have
  something unread.
- Switch with a click, from Search everything, with a two-finger swipe on
  macOS, or from the keyboard: Command+Option+Left and Right on macOS,
  Ctrl+Alt+Left and Right on Windows, Alt+Left and Right on Linux.
- The project or profile you were showing comes back after a restart.

### Composer

- A status pill above the message box shows what the chat is doing and what it
  needs: approvals, questions, secrets, usage limits, connection trouble and
  notices. It grows into a panel when you have something to answer. Requests
  always come first, and their buttons wait a moment, so a double click cannot
  answer the next one by accident.
- A command approval shows the request's title when it says more than the
  command and its reason.
- With a goal showing, the ring for maximum reasoning follows the message box
  only.
- A pending question no longer takes the Enter key from the message you are
  writing. Answer it in the status pill, with the keys 1 to 9 if you like.
  Your own answer can run over several lines, and Enter on the option you chose
  sends it.
- A closed request still shows its command or question in the pill, and an error
  about your message appears even while a request waits.
- The message box's menus open from their button with Reduce Motion on, and the
  branch menu stays inside its own chat in a split view.

### Chats

- The chat details card is denser: its controls sit inline, and session, weekly
  and context usage are always visible. All three show what is left, and Claude's
  separate weekly limit for apps is named as such.
- The list of panels you can open shows only the ones that can open right now.
- A run that fails is reported once, as a short block in the conversation.
- A long chat returns to the message you were reading after you visit Settings,
  Tasks, Schedules or the Library.
- A keyboard shortcut pressed while a dialog is closing is no longer lost.
- When part of the window cannot load, it says so where it would have been and
  offers Retry, and the rest of the chat keeps working.
- Inertia loads less code when it starts and when a chat opens than it did in
  0.0.96.
- The first words of an answer appear sooner, and Settings and the terminal open
  faster.
- Chats use much less processor time while an answer streams, which helps most
  when several chats run at once or on slower computers.
- Chats with many delegated tasks stay responsive as the chat grows.
- A delegated task keeps recording its progress if the project folder is moved
  or removed while the chat is running.

### Settings

- Settings opens on one searchable list of every category with its current
  value. Press `/` to search, open a category, and use Escape to step back.

### What's new

- After updating, Inertia shows the new features once, each with a short
  demonstration and a button to try it. You can reopen it from Help, Search
  everything or Settings.
- Help explains chat groups, profiles and selecting several chats.

### Agents and providers

- Token totals from Cursor, Kimi Code, Grok and Antigravity are kept again, and
  include subagent use when the provider reports a session total. A malformed
  total no longer replaces the usage already saved for a chat.
- When Claude is waiting for an account usage limit to reset, Inertia says so
  and shows when the limit resets. It waits when the reset is within 12
  minutes and otherwise ends the turn as usage-limited straight away.
- Kimi Code's retry and approval-review notices appear as activity in the
  turn and no longer inside the answer.
- OpenCode 2.2.3 and newer receive the plugin restriction in the form they now
  read.
- New API keys start on the current model at the price they had: Claude Fable
  5.2, Opus 5.6, Sonnet 5.6 and Haiku 5.5, and GPT-6.2 Sol, with GPT-6.3 Astra
  to choose. Cost estimates know the newest models.
- Checked without signing in: Codex App Server 0.180.0, Claude Code 2.1.357,
  Kimi Code 2.11.0, Pi 1.12.0 and OpenCode 2.6.7.

### Dependencies

- Electron 45.8.2, Claude Agent SDK 0.3.357, Anthropic SDK 1.25.0, Cursor SDK
  1.7.0 and Agent Client Protocol SDK 2.16.0.
- TanStack Virtual 3.15.4, highlight.js 11.13.0, Lucide 1.96.0, ws 8.23.4,
  xa11y 0.16.4 and Inter 5.3.2.
- hono 4.13.28 and parse5 8.1.1, which fix security advisories in the
  production dependency audit.
- Development tools: TypeScript 7.1.2, oxlint 1.99.0, oxlint-tsgolint 7.1.2000
  and Babel parser 7.29.21.

## 0.0.96 — 2026-12-17

A fix for messages sent to an agent twice when you send them while it is still
working.

### Conversations

- A message you send to Claude while it is working, or a queued message you
  send straight away, now reaches it once. Claude read it during the turn, but
  Inertia missed the confirmation, so when the turn ended it queued the same
  message again and sent it a second time. This affected Claude chats since
  0.0.86.
- A message Claude really did not read before its turn ended is still sent
  again, once, so nothing you write is lost.
- With Codex, OpenCode, Pi and Cursor, a message the agent had already taken
  during its turn no longer comes back to the queue when Inertia restarts after
  closing unexpectedly in the middle of that turn.
- Stopping Claude after it has read your message no longer says that the
  delivery was not confirmed.

### Dependencies

- The updater uses semver 7.8.6, which fixes a moderate security advisory
  about slow version-range parsing.

## 0.0.95 — 2026-12-15

A fix for the project badges in the project filter, a sweep of layout,
truncation and focus problems across the app, and dependency updates.

### Sidebar

- In the sidebar's project filter, each project's initials badge is a small
  rounded square with its initials centred again, matching the badges beside
  your chats. Since 0.0.91 a style meant for each entry's name and path also
  applied to the badge, so it stretched into a wide grey bar with the initials
  pushed to one side.
- While an update downloads or waits to install, its progress strip sits on
  its own row above the sidebar's bottom buttons again, instead of squeezing
  them and pushing several past the sidebar's edge. In a narrow sidebar the
  buttons shrink, and wrap onto a second row only when they no longer fit.
- A chat whose project has a long name keeps its status and time visible; the
  project name now shortens with an ellipsis.

### Composer

- The project chip in the composer shows the project's colour, as the sidebar
  and the header do.
- In the agent menu, long agent names and `/calling` handles end with an
  ellipsis instead of pushing the handle out of the menu. A long description
  gives way before the name does.
- The chip for an agent you are calling keeps its icon centred, and a long
  agent name ends with an ellipsis instead of running under the stop button.
- The keyboard focus ring on an attachment's open and remove buttons is no
  longer cut off.

### Chat answers

- A code block's header shortens a long file path with an ellipsis instead of
  cutting it off mid-character, and its Wrap and Copy buttons keep their size
  instead of squeezing into a column of letters.
- The keyboard focus ring is fully visible on collapsible sections, the
  changed-files summary, a citation's quote, links in a table's first column
  and the timeline minimap.
- The "could not copy" message under a code block no longer adds extra space.
- The ring around subagent avatars matches the background behind them, in the
  open subagent list and when you hover a row.

### Tools and panels

- In Changes, the review buttons beside a file's name and a hunk's actions stay
  in one row instead of stacking.
- After you close the commit dialog you opened from Changes, keyboard focus
  returns to its Commit button instead of the top of the window.
- Maximising a tools panel also hides a docked watcher, and in a split chat the
  maximised panel fills the whole pane.
- Usage sources in the Limits panel shows an arrow that says it opens and
  closes.
- Daily work draws Antigravity and Pi in their own colours instead of grey,
  and Grok Build in the same neutral tone the Limits panel uses for it.

### Settings

- On a short window or at a large interface scale, the settings list scrolls
  instead of cutting off its last sections.

### Accessibility

- With a high-contrast theme (forced colours), the focused item in a menu and
  the highlighted option in the command palette, project filter, composer
  menus and model chooser show an outline, and focused text fields in dialogs,
  settings and searches show one too. Forced colours replace the backgrounds
  and borders that mark them otherwise.

### Dependencies

- Updated Electron (45.7.0), the Claude Agent SDK (0.3.346), Agent Client
  Protocol SDK (2.15.0), Cursor SDK (1.5.7), Anthropic SDK (1.20.0), Lucide
  icons, TanStack Virtual, ws, xa11y, Inter, Playwright, oxlint, Babel parser
  and user-event.

## 0.0.94 — 2026-12-11

Antigravity's account quota in the Limits panel.

### Usage and limits

- The Limits panel now shows how much of your Antigravity quota is left, per
  model group (for example Gemini models, and Claude and GPT models), for both
  the weekly and the 5-hour limit, with the reset time when Antigravity reports
  one. A limit Antigravity says does not currently apply is shown as not in
  effect instead of as full. Inertia reads this with `agy usage --json` on this
  computer, never through a shell, and a failed read never blocks a chat.
  Antigravity limits appear only in the Limits panel for now, not in the
  composer's usage indicator, and they don't schedule resumes.

## 0.0.93 — 2026-12-10

Control over who runs Etendo and Openbravo builds, a one-click way to report a
recorded incident, help next to the features it explains, and clearer CI
signals.

### Chats

- In chats on an Etendo or Openbravo environment, the composer has a control
  for who runs ERP builds. **Tell me what to run** (the default) tells the
  agent to report the build, deploy or database update you need to run
  (`update.database`, `smartbuild`, `compile.complete.deploy` and the other
  core build targets), and refuses those commands where Inertia can approve
  or decline them. **Agent runs ERP builds** lets the agent run them. The
  choice is saved per chat, and subagents and forks follow it. The control
  and the user guide say which agents and access modes enforce the refusal
  and which rely on the instruction alone.

### Diagnostics and help

- Each incident in Settings → Diagnostics has **Report this incident**, which
  opens the issue reporter with the incident's redacted record and facts
  already in the description. You still review and confirm the issue before
  anything is sent, and you can edit everything.
- Issue reports say how Inertia was installed (AppImage, packaged app or
  development build), and background Git failures record their exit code.
- Duo, Split view, Review and ship, Report an issue, Projects and Diagnostics
  have a small help button with a short demo of how the feature works.
  Settings → Help lets you choose which ones are shown.

### Providers

- OpenCode 1.x's first plugin-free check installs OpenCode's plugin package
  once fewer, so it finishes in about two thirds of the time.

### Reliability

- A scheduled nightly check that GitHub never gave a macOS runner is reported
  as runner capacity, not as a failed certification. Two such nights in a
  row still reopen the tracking issue.
- The weekly provider compatibility check also covers the latest Antigravity,
  Grok Build and Pi releases, downloads only from their official sources,
  and no longer times out while OpenCode installs its plugin package.
- End-to-end test fixtures use IDs that can't collide between runs.

## 0.0.92 — 2026-12-10

Provider updates for the latest Claude Code, Codex, OpenCode, Grok,
Antigravity and Pi releases, and the December dependency updates.

### Providers

- With Claude Code 2.1.334 and later, a chat whose saved Claude session can no
  longer be found failed instead of continuing. It again continues in a new
  Claude session.
- Claude Code's new startup refusals have their own messages: your
  organization sign-in ended (sign in again), or updated terms are waiting
  (review them in a terminal or accept them on claude.ai).
- Claude runs that Inertia isolates keep Claude Code's built-in Artifacts
  server switched off, which Claude Code 2.1.337 no longer did on its own.
- Codex 0.175 is supported, and forked or resumed Codex chats keep approvals
  with you instead of Codex's new automatic reviewer.
- OpenCode 2 is detected correctly again; its `v`-prefixed version made
  Inertia report plugin-free mode as unavailable.
- OpenCode's first plugin-free check could time out while OpenCode downloaded
  its plugin package. That step now gets up to two minutes, and the download
  is cached in Inertia's data folder, so later checks are fast.
- Grok Build 2.0's installer can take over the `cursor-agent` and `agent`
  commands. Inertia no longer runs Grok in their place as if it were Cursor:
  Cursor reads as not installed with a pointer to the Grok provider. Grok is
  also found while you are signed out.
- Antigravity needs 1.5.28 or newer. Older versions saved Inertia's tool
  connection credentials into saved conversations and could resume an
  unrelated conversation. Update it from Settings → Agents, or run
  `agy update`, then refresh.
- Pi shows its compaction again, ends its processes gracefully instead of
  killing them (which could invalidate a sign-in that was refreshing), and
  says so when Pi itself stopped a run.

### Dependencies

- Updated the Claude Agent SDK (0.3.336), Agent Client Protocol SDK (2.12.1),
  Cursor SDK (1.5.4), Anthropic SDK, Lucide icons, TanStack Virtual, oxlint,
  Babel parser, user-event and `actions/setup-node`. Three tar advisories in
  the development-only packaging chain are recorded as reviewed exceptions
  until a fixed tar can be used.

## 0.0.91 — 2026-12-04

A new look built on T3 Code's layout with Synara's motion, subagents that stay
in one group and say why they failed, and subagent approvals you can answer
from the parent chat.

### Look and feel

- Inertia is restyled on T3 Code's visual system: a true black dark theme, a
  near-white light one, Inter on Linux and Windows, and T3's radii,
  shadows and controls. Your color theme and custom colors still apply.
- Answers stream in smoothly and new blocks fade in. Reduced motion turns this
  off.
- The sidebar has a **Working** shelf above the list for chats that are
  running or waiting on their subagents. **Settled** replaces Done: a chat
  reads **Done** until you've seen it, then **Completed**. Rows have Snooze
  and Settle actions, each with an undo notice.
- The composer's notices dock to it as banners, questions open as a drawer
  above it, and Work mode, Access and Branch sit in a strip under it.
- Answers end with a footer that has **Edit from here**, which restores the
  prompt and its attachments, and a card lists the files the turn changed.
- The Changes panel has one toolbar with review filters and hunk navigation,
  and stacks files in place on narrow windows.
- Timers count whole seconds ("3m 10s"), and folded reasoning reads "Thought
  for Ns".

### Agents and subagents

- One turn's subagents now form one group, placed right after the call that
  started them, instead of splitting into several groups as they finished.
- When a subagent fails, its result and the message sent back to the parent
  carry the provider's real error, not "the provider reported an error".
- Codex subagents no longer fail on Codex 0.172 and later, which rejected the
  way Inertia sent its tools.
- After the turn ends, the chat shows **Waiting on N subagents** with a timer,
  **Details** and **Stop**, and the sidebar reads **Waiting** until they finish.
  **Details** opens a Background work dialog with each running subagent.
- A subagent's approval appears as a card above the parent's composer, so you
  can approve or deny it without opening the subagent.
- An agent's pane shows its usage, for example "128K tokens · 14 tool uses".
  The separate "Agent details" line under subagents is gone.
- Deleting a chat now removes all of its orchestration records, so it can't
  come back after a rebuild.

### Fixes

- On Windows on ARM, terminal shells ran under x64 emulation and the first one
  could take up to 16 seconds to appear. They now run natively and start in
  under a second.
- The new-chat composer shows its branch again, and a lone terminal's Close
  works after its session ends.
- Approval details no longer repeat the command they're asking about.
- The terminal no longer shows a black strip under its last row in light
  themes.

## 0.0.90 — 2026-12-03

Subagents now live entirely under the chat that started them, and stopping,
cancelling and deleting them behaves the same way every time.

### Agents and subagents

- A subagent's chat never shows up as a chat of its own: not in the chat list,
  search, the command palette, archived chats, notifications or completion
  sounds, the mascot, or Private Connect. You find it under its parent's
  **Previous agents**, and archived ones stay there too. This includes chats
  from delegations that failed or were interrupted, which older versions left
  in the chat list.
- When a subagent needs an approval or has a question, its parent chat shows it
  in the chat list, the mascot and notifications, and clears it once answered.
- Deleting a chat now deletes its subagents too. Every one of them is checked
  first, so if anything blocks the delete (a running turn, a worktree that
  can't be removed, a Duo session), nothing is removed. Subagents left behind by
  older versions are cleaned up on start.
- **Stop** on the parent stops its running subagents but keeps the results of
  the ones that already finished, including one that finishes while you press
  Stop. Cancelling a task outright still discards it.
- Usage from subagents now counts towards their parent chat in Daily Work.
- On a phone or browser connected with Private Connect, a subagent opens when
  its parent chat is shared there; it is still never listed on its own.
- The model that actually ran each turn is recorded, and shown when the
  provider used a different one than you picked.
- Agents load fewer tools up front and look the rest up when they need them,
  which leaves more room in their context. Calls made this way are labelled by
  the tool they ran.

### Fixes

- On Windows, a cloned project's folder could pass the identity check after
  being swapped for another one, because large NTFS file ids lost precision.
  They are now compared exactly.
- Clicking **Load Cursor SDK models** right as the model picker opened could
  finish without showing any models. The load now always completes.

## 0.0.89 — 2026-12-01

Delegated agents now sit next to the chat's own subagents, stay out of the
chat list, and the Cite comment box opens where you cited.

### Fixes

- The comment box for a citation opened at the far left of the window, over
  the chat list, squashed into a thin bar with its text box and buttons
  spilling out underneath. It now opens at full size just below the text you
  cited, inside the conversation.
- A chat started by an agent's delegated task could show up in the chat list
  for a moment while it was being set up, and for longer when it got its own
  worktree. It is now linked to its parent from the moment it exists, so it
  only ever appears under that chat's **Previous agents**.
- The process launcher used by the MCP and OpenCode integrations is updated
  for a security advisory about running batch files on Windows
  (GHSA-ghv9-86vm-4v8m).

### Agents and subagents

- A turn's subagent summary in the conversation now lists delegated tasks
  alongside the provider's own subagents, so "spawn an Opus and a Sol" shows
  **2 subagents** with both rows: name, model and effort, status and how long
  each ran. Click a delegated row to open its chat beside the conversation.

## 0.0.88 — 2026-11-30

A fix for installs that showed no projects or chats after updating, agents that
now actually delegate their subagents so they appear under the chat, and Cite:
quote part of an agent's answer back to it.

### Fixes

- Updating straight from a build older than the Antigravity ACP change could
  leave the window empty with "Inertia received an unreadable response from
  its local service". One Antigravity chat whose saved session still named
  the old harness made the whole app state unreadable. That session is now
  cleared on upgrade, and a chat whose saved session no longer matches its
  model is read as having none, so one chat can never hide the others again.
  The chat itself and its messages are kept; its next message starts a fresh
  session with the earlier messages as context.

### Agents and subagents

- Asked to "spawn" or "start a subagent", agents now delegate the work, so it
  shows under the chat's **Previous agents** and opens beside it. They use
  their own built-in subagent only for the same provider and model with no
  extra settings, and start a separate top-level chat only when you ask for a
  new chat.
- Claude's and Codex's own built-in subagents are listed under **Previous
  agents** too, with their status and how long they ran. Click one, or its
  row in the transcript, to open it as a read-only tab beside the chat with
  its task, steps and live activity. This works in the main window, split
  view and detached windows.
- Agents read any chat in the same project without asking you first, in
  every access mode. Changing a chat (sending, creating, delegating,
  stopping) still asks where it did before.

### Cite

- Select text in an agent's answer and press **Cite** to quote it in the
  composer, optionally with a comment. The sent message shows the quote as a
  card; click it to jump back to the highlighted text, also in another chat,
  a delegated agent or a detached window. The agent receives each quote and
  comment as labelled reference material.
- Quotes survive drafts, the queue and queued-message edits, and message
  search finds words inside them.

### Split view

- Opening an agent from the chat details popover in split view closes the
  popover, re-pinning a chat no longer brings back a deleted agent's tab, and
  the popover's height follows a composer that appears later.

### Dependencies

- Electron 45.5.0, Claude Agent SDK 0.3.332, Agent Client Protocol SDK 2.12.0,
  Cursor SDK 1.5.2, Anthropic SDK 1.14.0, @napi-rs/canvas 1.2.1, Vitest 5.1.2
  and smaller updates. Cursor runs that compact their context keep working,
  ACP agents that close their output right after answering no longer fail
  the turn, and Claude's new sideload startup failure has a clear message.

## 0.0.87 — 2026-11-29

Delegated agents now live under the chat that started them, the way T3 Code
handles subagents. They no longer fill the chat list: you see them in a chat
details card and open them beside the chat in the right panel, each with its
own composer.

### Delegated agents

- Chats an agent delegates to are no longer listed as separate chats. They stay
  out of the sidebar, its search, shelves and counts, the Cmd+K palette,
  message search, the `@` chat picker, the terminal resume picker and the
  scheduled-task chat picker. Forks and chats an agent creates directly stay
  listed.
- When a delegated agent needs you, its parent chat says so: the parent's row
  shows **Approval** or **Input**, even if it was already in Done. While a
  delegated chat is open in the main view, the sidebar highlights its parent.
- The new **chat details** card (header button, Cmd/Ctrl+Shift+B) shows the
  chat's workspace, branch and agents. Running agents sit at the top, and
  finished ones go under a collapsed **Previous agents** list with their
  provider, status and how long they ran. Hover a row for its details and a
  preview of its result, or right-click it to stop it, open it, or manage its
  task.
- **Delegated tasks**, at the end of the card, replaces the "Delegated work"
  list above the transcript: continue with results, dismiss a result, cancel a
  task or change whether the chat continues when it finishes.
- Click an agent to open it as a tab in the right panel. Its transcript and
  composer are its own, so you can send, steer, stop and answer it without
  leaving the parent. Cmd/Ctrl-click opens it in the main view instead, and
  **Settings → Chats → Open agents in** swaps the two.
- An agent's own agents open as more tabs in the same panel. Archived agents
  stay listed and open read-only, with **Restore chat**.
- Chats pinned in split view and detached chat windows show their agents too.
  A detached window can manage its tasks; opening an agent beside the chat
  needs the main window.

### Panels

- The right panel can be maximized (Ctrl+Alt+E, ⌘⌥E on macOS), including in
  stacked split view.
- Shift-click selects a range of panel tabs to close together, and
  Cmd/Ctrl+Shift+T reopens the last closed tab.

### Private Connect and agents

- Private Connect no longer lists delegated chats under a project-wide grant.
  A delegated chat you shared directly stays listed.
- `inertia_list_conversations` hides delegated chats unless asked for them.

### Fixes

- Cancelling an edit to a queued message right as a pasted file appeared could
  leave that upload unreleased.
- Switching chats with the details card docked no longer restores the
  transcript scroll position at the wrong width.

## 0.0.86 — 2026-11-28

Orchestrator V2: durable queues, forks with rollback and merge-back, managed
delegation, and scheduled tasks. Also in-app previews of agent-linked media,
Antigravity over its official Agent Client Protocol, more reliable secret
requests, faster streaming and chat loading, and the fixes from a full review
of everything since 0.0.85.

### Orchestration

- Sends, Stop, configuration changes and queue edits are now durable commands
  with receipts. A restart, crash or detached window no longer loses or
  repeats them, and Stop always wins over work that was about to start.
- **Fork from here** branches a chat from a completed turn, natively for
  Claude and Codex even while a later turn is still running, and
  **Merge findings** brings a fork's work back into its source chat. Rolling
  a turn back restores its files and keeps forks and merge-backs consistent.
- Agents can delegate work to other chats and get the results back
  automatically, with **Delegated tasks**, delegation lineage and **Agent
  details** to follow them. A parent chat continues when a delegated task
  finishes or asks a question; turn off **Continue chats automatically when
  delegated tasks finish** in **Settings → Chats** to review results first
  with **Continue with results**.
- New typed agent tools let agents fork and configure chats, merge a fork
  back, search messages and read another conversation, always within the
  chat's own mode and access limits.

### Scheduled tasks

- **Schedules** in the sidebar runs a prompt every interval, at fixed times on
  chosen weekdays, or once. Each run goes into a chosen chat or a new chat,
  with retries, **Run now**, and history. Schedules are local only and are
  also available to paired Private Connect devices that have access.

### Composer and queue

- The queue is kept by the local service. **Resume queue** continues a
  paused queue, queued messages are edited in place in the composer, and a
  follow-up the provider accepted but never read is queued and runs next
  instead of failing the turn.

### Media previews

- Images, videos, audio, PDFs and spreadsheets that agents link or embed now
  open inside Inertia: 4K screenshots, SVG (sandboxed), AVIF, BMP and ICO
  images, inline video and audio players, and the PDF and spreadsheet
  viewers for `.pdf`, `.xlsx`, `.xlsm`, `.xls`, `.ods`, `.csv` and `.tsv`
  files. Only files inside the project are loaded automatically, and
  oversized or malformed files are refused safely.

### Agent secrets

- Agents ask for a secret through a secret card more reliably. Cards no longer
  snap back to an earlier state, a stopped turn cancels its pending request,
  and saved secrets survive restarts and keychain retries.

### Performance

- Streaming answers, long chats, the sidebar, message search, workspace
  search and Git status do much less work per update, so large chats and
  workspaces stay responsive.
- Shutdown no longer waits behind database compaction or backup, and detached
  windows, CAD export and Private Connect pairing are better isolated.

### Providers

- Upgraded Antigravity from the headless CLI wrapper (`antigravity-cli`, `agy >= 1.2.2`)
  to the built-in official Agent Client Protocol server (`agy acp --stdio
  --process-per-session`, harness `antigravity-acp`, requiring `agy >= 1.5.17`)
  across macOS (Intel and Apple Silicon), Linux, and Windows.
- Antigravity chats now support **Supervised** interactive approvals, native
  image attachments and Window Snapshots, server-advertised models and reasoning
  effort levels (including **Extra high** / `xhigh` and **Max**, while hiding
  effort controls on fixed-effort models like Orchestrator), reasoning
  summaries, tool diffs, plans, provider slash commands, context window usage
  updates, Inertia HTTP MCP host tools (Browser, CAD, workspace, visual replies,
  and secret cards), approval-routed Private Connect prompts, and
  approval-enforced read-only Watchers.

### Fixes from the post-0.0.85 review

- Rolling back a turn in a project that is a subfolder of its repository no
  longer deletes or overwrites the wrong files, and refuses when a file was
  edited after that turn.
- Recovery, rollback, post-turn and manual checkpoints are no longer skipped
  after slow captures.
- Private Connect: a paired device can no longer overwrite a queued message
  with its redacted copy. **Send now** respects update holds and file
  restores, and is offered only for the front message during a turn. Another
  device can no longer lock out a valid pairing.
- Queue: a removed follow-up no longer stops the queue from starting, "waiting
  to steer" clears when its run ends, and the list no longer blanks while it
  refreshes.
- Delegation: fan-outs of more than 13 tasks deliver their results, and Stop
  and archive disarm every task.
- Secrets and credentials no longer leak through terminal control sequences,
  nested Codex error headers or provider JSON.
- A provider that floods approvals or questions is stopped. OpenCode 2 Stop
  interrupts reliably, and empty session ids are refused.
- Spreadsheets whose entries hide their real size are refused instead of
  freezing the window.

## 0.0.85 — 2026-11-25

Full-history message search, an editable queue that keeps unsent files across
chats, Office, notebook and EPUB attachments, point-and-comment on local
previews, opening files at the cited line in your editor, portable recovery
backups with attachments, database compaction, bounded Git checkpoints, and
lighter live updates.

### Search

- Message search in the command palette (`Ctrl/Cmd+K`) now indexes your whole
  history in small background slices so older chats stay searchable without
  pausing the app. Matches arrive newest first; choose **Search older
  messages** to continue further back through history.

### Composer and queue

- Unsent attachments stay with your draft when you switch to another chat and
  come back, instead of disappearing before you send.
- The message queue lists every waiting message, lets you pull one back into
  the composer to edit (preserving its text, attachments and annotations),
  accepts documents as well as images, and re-sends with the chat's current
  settings—asking for confirmation if those settings became broader.

### Attachments and recovery

- Attach Word (`.docx`), PowerPoint (`.pptx`), RTF (`.rtf`), OpenDocument
  (`.odt`, `.ods`, `.odp`), Jupyter notebooks (`.ipynb`) and EPUB books
  (`.epub`) so agents can read their text alongside PDFs, spreadsheets and
  images.
- **Settings → Data → Portable recovery export** can now include retained
  attachments (**Include attachments**) in a single portable `.tar` bundle
  and restore them cleanly on import.

### Preview and editor

- Point at any element on a local preview page (**Comment on this element**)
  to capture a cropped screenshot with its selector, role, bounds, sanitized
  HTML and your comment straight into the composer.
- Choose a **Preferred editor** (VS Code, Cursor, Zed, JetBrains IDEs and
  others) under **Settings → Chats → Review and terminal** to open project
  files and cited `path:line` links directly at that line in your editor.

### Storage, checkpoints and performance

- **Settings → Data** shows the database size and reclaimable free space with
  **Compact now** to shrink it cleanly; new databases start with incremental
  auto-vacuum enabled.
- Git checkpoint refs are now bounded per chat and per repository, cleaned up
  when a project is removed, and expired checkpoints clearly show *No longer
  available*.
- Archived chats stay out of the live shell snapshot, internal reads no
  longer rebuild the whole snapshot, and long command or tool outputs load on
  expand and stream incrementally.

### Releases

- Windows release builds now support Azure Artifact Signing, enabling
  verified in-app updates on Windows once the signing secrets are configured.

### Dependencies

- Updated the Claude Agent SDK to 0.3.329. If a wrapper script keeps Claude
  Code from reading the settings Inertia sends at start-up, the chat now says
  so instead of showing a generic failure.
- Updated the Agent Client Protocol SDK used by Cursor, Kimi and Grok to
  2.8.0, the Anthropic SDK to 1.11.0 and the OpenCode SDK to 1.19.6. Plans
  an agent writes as a link to a file are no longer shown; the protocol
  dropped them.

## 0.0.84 — 2026-11-22

Agents that work in AutoCAD and SketchUp, four new colour themes and a dark
mode with depth again, an installer half the size, your provider's own slash
commands, and agents that show you a full message while they work.

### AutoCAD and SketchUp

- Agents can read and edit the drawing or model you have open in AutoCAD for
  Windows or in SketchUp Pro on Windows and macOS. They can say what is
  selected, find objects by layer or type, and capture the view. They can
  draw, move, copy, mirror, scale, offset, rotate, recolour and retag objects,
  insert blocks, and add arcs, hatches and dimensions. Turn it on per project
  with **Agent CAD tools** in the project's settings; it is off by default.
- Every change is previewed first and applied as one Undo step, with no
  dialog in the CAD app. A change whose objects were edited since the preview
  is not applied. The agent tells you when an outcome is unknown or when a
  drawing has unsaved changes.
- With full AutoCAD installed, agents can export a drawing to PNG, PDF, DXF or
  DWG, always working on a copy, and save a copy of your drawing once you
  approve its name. See [AutoCAD and SketchUp](docs/user/cad.md).

### Look

- Four new colour themes: Graphite, Blossom, Lagoon and Saffron, in
  Settings → Appearance next to Inertia, Grove, Ocean, Ember and Iris.
- Dark mode has depth again. The sidebar, the chat and raised cards each sit
  on their own step, borders and muted text are easier to read, and primary
  buttons use a saturated fill with white text instead of a pale wash.
- The send button glows with the theme colour once there is something to
  send, turns slowly while a message is sending, and becomes a plain outlined
  Stop during a run. With reduced motion it stays still, and Windows high
  contrast shows a plain system button.

### Composer and chats

- The `/` menu also lists the provider's own commands for Claude, Cursor,
  Kimi and Grok, with their argument hints. Pick one to fill it in, or press
  Enter on an exact match to send it. A provider command is sent on its own,
  without attached files or context.
- Subagents appear where the agent started them in the transcript instead of
  at the bottom of the turn, and keep that place when they finish and after a
  restart.
- Claude skills can contain links to files and folders. A link is followed
  when its target is inside the skill, or where a linked skill folder may
  point: inside the repository for a repository skill, or, for your own
  skills, anywhere but your home folder, its parents and the rest of
  `~/.claude`. Version-control folders and links that loop back into the
  skill are still refused.

### Agent tools

- An agent can show you a draft, a code block or the subject of a question in
  full while it works, instead of a shortened summary. The message appears in
  the turn where the agent sent it, marked *Sent mid-turn*, stays in view
  when the turn folds, and survives a restart. It is never taken for the
  agent's reply. Message search, Private Connect and chats that read this one
  see its text.
- A chat that started another chat can see the questions that chat is
  waiting on and answer them, after you approve the answer on a card that
  shows each question and the proposed answer. Approvals, secret requests,
  plan approvals and the chat picker stay yours: the agent never sees them
  and is told to ask you instead.
- An agent sending to a chat it started can now choose how: join the running
  turn, add the message to that chat's queue to run next (up to three, which
  you can see and remove), or stop the running turn and start again with the
  message. The approval card says which.
- Agents can list the models and backends a new chat can use, and why one
  can't run right now. They can also read the pull request for the chat's
  branch: its state, whether it can merge, the review decision, and its
  checks with failures first.
- Claude always has the secret request tool at hand, so it asks for a secret
  on the private card instead of in the chat.

### Browser agent

- Agents can double- and triple-click, hold Shift, Control, Alt or Meta while
  clicking or pressing a key, scroll sideways, and drag one control onto
  another, including on pages that use native HTML drag and drop. A drag
  never carries a file, needs both controls in view, and its approval names
  both. Clicks at a screen position are not offered, because an approval
  could not say what they would hit.
- Agents can wait for the page to reach a path such as `/orders/*`, or for a
  control to disappear. They still only see a page's origin: a wait compares
  the whole path and answers only whether it matched.
- Scrolling by pixels went the wrong way: scrolling down scrolled up. The
  arrow keys reached pages as an unidentified key and stopped the agent as if
  the user had typed. Both work now.

### Smaller download

- The installer is about half the size. Files the app never runs are no
  longer shipped, among them the copy of Claude Code inside the Claude Agent
  SDK; Inertia runs the Claude Code you installed. On Windows x64 the
  installer went from 281 MB to 146 MB, and the installed app from 894 MB to
  482 MB.

### Security

- On Windows, a repository can no longer run its own program in place of Git,
  Node or the command processor. A `git.exe`, `node.cmd` or `cmd.exe`
  committed to a project used to be picked up from the project folder when
  Inertia ran Git or started Codex, OpenCode, Kimi, Grok, Cursor or
  Antigravity there. Inertia now finds Git by its full path and never looks
  in the project folder for a program it starts itself. Your own terminal and
  project actions keep your usual Windows setting.
- Clicking a link to a file outside the project opens it only when it is
  plain text, Markdown, JSON or YAML, an image, a PDF, or audio or video.
  Anything else, including scripts, Office and OpenDocument files, CSV and
  Remote Desktop or Windows library files, is shown in its folder instead.
  Windows spellings that disguised a project file as an outside one are
  refused.
- A local program can no longer crash Inertia's background service by
  opening and resetting a connection to it, and idle connections are closed
  within seconds.
- If Inertia cannot remove its Tailscale Serve address when Private Connect
  turns off, it keeps the local port closed and retries, instead of leaving
  the address open for another program on the computer to answer. An address
  left by a session that ended abruptly is removed at the next start, and
  Private Connect turns back on once it is gone. Paired browsers are signed
  out only if another program was found holding the old port.
- Antigravity's Gemini key is hidden if the agent ever prints it, and xAI,
  Groq and Gemini keys, and secrets in web addresses, are hidden in activity
  details and issue reports.
- Updated `hono`, `@hono/node-server` and `minimatch` past their published
  advisories. Release builds no longer reuse cached packages from other
  workflows. Checks now fail on moderate advisories in shipped dependencies,
  and on any high advisory in build tools unless it has a reviewed,
  expiring exception.

### Dependencies

- Updated the Claude Agent SDK to 0.3.323. If a wrapper script keeps Claude
  Code from reading the managed settings Inertia sends at start-up, the chat
  now says so instead of showing a generic failure.
- Updated Electron to 45.4.1, with Chromium 156.0.8078.100 and Node 24.22.3.
- Updated `@napi-rs/canvas` to 1.1.1. A canvas stays usable while a JPEG
  encode is pending, and image bytes are fully drawn before they load.
- Updated `ws` to 8.23.0, which closes a connection that floods pings
  without reading the replies.
- Updated the Agent Client Protocol SDK used by Cursor, Kimi and Grok to
  2.6.0, the Anthropic SDK to 1.10.0, lucide-react to 1.76.0 and Tailwind CSS
  to 4.3.5. The help and question icons have a redrawn question mark.
- Updated xa11y, which window snapshots use to read the screen, to 0.16.1.
  Snapshots keep working on Linux displays scaled above 100% when a window's
  position or size is an odd number of pixels, which the new version would
  otherwise have refused.
- Kept better-sqlite3 at 13.0.3. The SQLite 3.54.1 that 13.1.1 and 13.2.0
  bundle prepares many of Inertia's queries again on every call, which made
  loading a chat's history about a third slower.

## 0.0.83 — 2026-11-11

Calmer chats, Grok, custom agents you call by name, secrets that never enter
the chat, one Usage popup with real limits and cost, and long chats that spend
far less usage.

### Chats

- A finished turn folds everything that happened on the way behind one row,
  **Worked for 3m 2s** (or **Stopped after 12s**), and shows only its
  answer. Open it to see the work in order, with each block's time on hover.
  The answer, changed files, failures, approvals and questions never fold, and
  the choice is kept for the session.
- Groups of tool calls read as sentences, such as *Ran 3 commands, edited 2
  files*, with failures and warnings still named.
- A turn's subagents share one row with their provider marks, a count and
  their state. Open it for one line per agent; a row opens that agent in
  **Background tasks**. Called custom agents keep their own block instead,
  and a Claude agent still running in the cloud reads *in the cloud* rather
  than as something to review.
- Repository paths in answers, like `src/renderer/src/App.tsx:42`, become
  chips that open the file in Files at that line. Paths outside the workspace,
  inside code blocks or links stay plain text.
- Your message shows its time and a Copy button on hover or focus.
- Choosing Build or Plan right after a chat's first reply is no longer
  refused with *Stop the active run*, leaving the old mode in place.
- Pressing End while an answer is still arriving keeps following it, instead
  of sometimes stopping just short and leaving **Jump to latest** showing.
- Earlier messages load without moving what you are reading. The message at
  the top of the transcript used to jump for a moment when the page arrived,
  could stay displaced if you touched the wheel or a key just then, and could
  be thrown back and forth when the page arrived while the transcript was
  still moving, for example after Home.
- Going to the start of a long chat always loads the earlier messages. On a
  busy computer the chat could snap back to the latest message, or stay at
  the start with nothing loading until you pressed **Load earlier messages**.
- Image thumbnails in a chat and in **Attachments** load when they come into
  view and unload when they leave it, even on a busy computer. When an image
  passed through the view faster than the app could keep up, it could stay
  loaded out of sight, or stay an icon while you were looking at it.
- Messages no longer wait while Inertia checks a Codex chat's goal. Opening
  or reconnecting a Codex chat starts a short check, and while Codex was slow
  to answer it your next message, in that chat or any other chat on the same
  folder, could sit on **Sending** for up to about 12 seconds. Compacting,
  restoring a checkpoint or deleting a chat during the check failed with a
  message about a resumed terminal. A chat's first reply no longer starts a
  check at all, and deleting a chat or removing its worktree stops a running
  check first.

### Composer and look

- The composer lays out in two rows: the message on top, every control below,
  with the branch as the last chip. Chips fold into **More** when the row runs
  out of space and come back as soon as it returns.
- The placeholder names only what works right now, for example *Ask anything.
  @ files, $ skills, / commands*.
- Typing `$` on the New chat screen lists the project's skills before the chat
  exists, and lists them again when you switch project or provider.
- The command palette, dialogs, menus, popovers and toasts sit on a
  translucent surface, solid under reduced transparency and forced colours.
  The sidebar's brand strip has a few slowly breathing stars, still under
  reduced motion.
- In a narrow window the navigation drawer dims the chat behind it again, and
  clicking the dimmed area closes the drawer. The chat used to look usable
  while the drawer was open but ignored every click.

### Providers

- **Grok** joins as a provider, through `grok agent stdio`. It signs in with
  your saved Grok login, or `XAI_API_KEY`, resumes its sessions, and shows its
  plans and questions in Inertia. Plan turns run in Grok's plan mode from the
  first turn.
- **Settings → Agents → Add provider** walks through Provider, Identity and
  Config, and says when a provider is not installed or needs you to sign in.

### Secrets

- An agent that needs a credential asks for it in a private card in the
  chat. What you type there never enters the chat, its database or the logs:
  the agent gets an owner-only file path it can read for up to 24 hours.
- The value and its common encodings are hidden from text, thinking and
  command output, also when long output is shortened around it.
- With a system keychain, a saved secret survives a restart. **Settings →
  Data → Agent secrets** and the card can revoke it at any time.
- The card works in a chat's own window too, and the agent waits up to ten
  minutes for an answer (four and a half on Cursor and Kimi).
- A secret must be at least 8 characters, and hiding it never touches the ids
  Inertia uses to track turns and approvals.
- On Windows, secret files stay in your user profile even when Inertia's data
  folder is somewhere else, such as a shared drive, so only your account can
  read them.

### Usage

- Long Claude chats on a subscription now offer **Compact and send** when you
  return after their one-hour prompt cache has expired, as API key chats
  already did, so the next turns re-read a short summary instead of the whole
  history.
- **Settings → Chats → Context → Compact large chats** can also compact an
  idle Claude chat about two minutes before its cache expires (**Before the
  cache expires**, beta), while its history is still cheap to read. It
  leaves chats you marked Done alone, and the chat keeps its place in the
  sidebar.
- Claude chats compact on their own at 400K tokens instead of about 967K on
  1M-token models. **Auto-compact Claude chats after** sets 200K, 300K, 400K,
  600K tokens or Claude Code's own default.
- Codex chats compact on their own at 300K tokens instead of about 95% of the
  model's context. **Auto-compact Codex chats after** sets 200K, 300K, 400K
  tokens or Codex's own default, and never goes above 90% of the model's
  context.
- A new session in an existing chat, after a provider switch or a reset,
  carries up to 64 KiB of the chat's earlier messages instead of 192 KiB, and
  points the agent at `inertia_request_context` for older turns. Agents that
  cannot use that tool still get 192 KiB.
- Inertia's own tools load only when Claude searches for them, also inside
  subagents, instead of being sent with every request. Because the tool list
  changes, each existing Claude chat re-reads its history uncached once, on its
  first turn after the update.
- Claude's context meter reads its counts from the last response instead of
  asking the token-count API after every message.
- `npm run usage:claude` summarizes Claude Code's own transcripts: weighted
  tokens per output token, context sizes, compactions and cache rebuilds, per
  app and for main chats and subagents separately.
- **Usage** is one popup with **Cost**, **Tokens** and **Limits** in its
  header, next to the period and provider filters, a refresh and a close
  button. The sidebar's Usage button, **All provider limits** in the composer
  and **All accounts** and **Usage history** in the Usage surface all open it,
  on the right tab. Press C, T or L to switch; it remembers the tab, the
  period and the providers you hid.
- **Limits** shows one card per window: what is left as a large number, a bar
  filled in the provider's colour with the part the next reset gives back
  hatched, a line for an even pace through the window, the countdown to the
  reset and an account's banked resets. Several equivalent accounts share a
  bar, one segment each. Select a segment for the account's details and to use
  a reset. The composer's quota and the Usage surface use the same bars.
- **Cost** works. It estimates what the recorded tokens would cost at public
  API list prices, per day, provider and model, split by token type and with
  what the cache saved. It is an estimate, not a bill: it says how many
  requests it covers and marks models without a known price **Unpriced**.
  Cursor requests stay Unpriced for now.
  Prices come from LiteLLM's public model price list. A copy ships with the
  build, so Cost works offline and never waits for the network.
- **New network request.** When Cost or Tokens is open and the prices are
  older than 24 hours, Inertia downloads the current list with one GET to
  `raw.githubusercontent.com` (`BerriAI/litellm`,
  `model_prices_and_context_window.json`). It sends no account, usage, model
  or project information. A failed download changes nothing: the prices
  Inertia already has stay in use.
- Claude's limits load in about a second instead of timing out. Inertia asked
  Claude Code for a usage report that scans a week of transcripts, which took
  15 to 30 seconds here against a 6 second limit; it now asks only for the
  plan limits. Limits also appear at once from the last reading and update
  account by account, and every provider is read at the same time.
- Claude's weekly limit for a model (today Fable) reads **Weekly · Fable**
  instead of *Claude extra usage · 7 day*, and it is one row: the value from
  a live chat replaces the last full reading instead of sitting beside it.
  A chat that stopped at this limit resumes when it resets, and Inertia does
  not resume a chat while it cannot tell whether an exhausted model limit
  covers it.
- A quota row no longer keeps a value from an earlier week, from another
  account or from before a Claude Code update while the panel says *Fresh*.
- Windows read **Session**, **Weekly**, **Weekly · Opus**… once, instead of
  *Claude · 7 day · 7 days*. The header meter and the quota warning use the
  same names (*Claude Session limit*, *Claude Weekly limit · Fable*).
- Reading limits in the Usage popup also refreshes the quota each chat shows.

### Chat windows

- A chat's own window also has the new Git, blame and search commands for
  its workspace. Worktree management and creating tasks stay in the main
  window.

### Window

- The window moves when you press and drag anywhere on the empty top bar,
  including above the sidebar and the right panel. Before, most of the bar's
  middle did nothing: only thin strips at its edges moved the window, fewer
  still with the sidebar collapsed or the chat list scrolled. Every control in
  the bar still works and nothing in it moved.

### Subagents and background commands

- When an agent hands work to a subagent, its row shows what the subagent is
  doing: its name or role, the model that actually runs it (marked
  *requested* when the provider has not reported one), its state, how long
  it has run and the step it is on. **Steps** lists its last eight tool calls
  and **Result** shows what it returned. Codex child agents appear as compact
  rows under the turn.
- Commands an agent runs in the background appear in the chat and in
  **Background tasks** with their command and state, and no longer keep a
  turn from finishing.
- **Stop** ends one Claude task or background command, even one that has
  only just started, and says so when Claude refuses or does not answer.
  **Move to background** lets a Claude agent keep working while the chat
  goes on.
- After Inertia restarts in the middle of a turn, its note lists the agents
  and background commands that ended with it.

### Agent tools

- Agents with Inertia's tools can read their own workspace: Git status, the
  turn's diff, the plan, the chat's goal, and the project's tasks and
  actions. Every read is limited in size, and secrets and local paths are
  removed before the agent sees it.
- A chat can wait up to 20 seconds at a time for a chat it started and read
  that chat's turns without asking you first. Waiting does not use up the
  turn's tool allowance.
- An agent is told only about the tools it can call on that turn. A resumed
  Codex chat that started before a tool existed is not told about it until
  its next new session, also after Inertia restarts. With Browser access
  off, the Browser tools answer that access is off.

### Custom agents

- Settings → Custom agents keeps a library of named agents, each with its
  own instructions, optional skills, an icon or character and an accent.
  Start from one of nine presets, reorder, duplicate, export and import
  them; an imported agent whose name is taken is renamed and you are told.
- Type `/calling` in any chat to pick an agent. It waits on the message box
  for that chat, also when you switch chats, and the next message you send
  goes to that agent.
- Claude, Codex, OpenCode and Cursor hand the request to a subagent with the
  agent's instructions; Kimi, Antigravity and Grok follow them in the chat
  itself. The transcript shows the called agent with its character, what it
  is doing, its status and time, and its report when it finishes.

### Plan

- Steps read from a reply appear only for replies in Plan mode, are marked
  as read from the reply and are never ticked off. **Implement** sends the
  plan's own text, and **Implement in a new chat** opens a new chat on the
  same worktree with the plan as its first draft.

### Terminal and Files

- The terminal opens web links, including OSC 8 links, through Inertia's
  link rules, opens printed file paths at their line and column, has a find
  bar (Ctrl+Shift+F, or Cmd+F on macOS) and **Add selection to prompt**.
- Files lets you select lines to **Ask about** or **Add to prompt**, and
  searches file names or contents.
- Files a chat's own messages carry can be attached again.

### Tasks

- **Create task from message**, and **Create task** on a plan step, make a
  task that links back to its chat without handing it to an agent.

### Git

- Diffs are syntax-highlighted, show which words changed, and switch between
  **Unified** and **Split** per chat.
- **Stage** and **Unstage** work per file in Changes and touch only the
  index.
- The commit message box has room for several lines and starts from a draft
  based on the review summary of the same changes.
- **History…** lists commits and opens any of them, and Files has a
  **Blame** gutter.
- **Settings → Projects → Worktrees** lists worktrees and removes one only
  when it is clean, unlocked, not in use and created by Inertia. Removal is
  never forced.

### Palette and keyboard

- Cmd/Ctrl+K has Surfaces, Git and Window groups, and Cmd/Ctrl+G opens a
  surface from anywhere.
- A focused Browser page keeps the keys Inertia does not use, such as
  Ctrl+Y, Ctrl+U and Ctrl+H.

### Dependencies

- Updated the Claude Agent SDK to 0.3.319. When a Claude Code configuration
  file isn't valid JSON, or a wrapper script changes what Inertia sends
  Claude Code at start-up, the chat now says so instead of showing a generic
  failure. If Claude Code reports that a full disk kept it from saving part
  of a chat, that shows in the chat too. The Claude Code it bundles is about
  42 MB larger on every platform.
- Updated Electron to 45.2.3, with Chromium 156.0.8078.80 and Node 24.22.2.
- Updated `@napi-rs/canvas` to 1.1.0. Its Linux build now binds its own Skia
  symbols, so it no longer crashes inside Electron as 1.0.12 and 1.0.13 did.
  PDF.js shares the same copy instead of shipping a second one.
- Updated PDF.js to 6.5.438. Scanned PDFs and PDF pages with charts or
  little text are still sent to the agent as page images; PDF.js 6.5 changed
  how it asks for a drawing surface, which would otherwise have dropped them.
- Updated the Agent Client Protocol SDK used by Cursor, Kimi and Grok to
  2.4.0, lucide-react to 1.69.0, TanStack Virtual to 3.14.26, ws to 8.22.1
  and Tailwind CSS to 4.3.4.
- Development: Playwright 1.65, Vitest 5.1, oxlint 1.91 and Babel's parser
  7.29.13.

## 0.0.82 — 2026-11-03

A Library for the answers worth keeping and the pages your agents drew.

### Library

- A new **Library** in the sidebar, below Tasks, and in the command palette,
  keeps the answers you save. Choose the bookmark beside Copy under a finished
  reply to save it. It goes to the category you used last, and the menu that
  opens lets you move it, make a new category or remove it again.
- Name your own categories, rename them or delete them; deleting one moves its
  answers to *Unsorted*. Search finds saved answers by title, text, chat,
  project or category, and you can rename a saved answer.
- **Open in chat** takes you back to the chat and lands on that reply with a
  brief highlight, even far back in a long history or in a chat open in its
  own window. An answer in an archived chat offers **Restore and open**.
- **Pages** shows every page an agent drew for you, across all chats, as live
  previews. Open one full size, then **Go to answer** to read the turn it came
  from.
- A search result you open gets the same brief highlight.
- Deleting a chat also removes its saved answers.

## 0.0.81 — 2026-11-03

Large Claude skills that work, a reader who stays where they stop, Linux
window controls inside the app, a larger allowance for Inertia's own tools,
and minimum versions for Claude Code and OpenCode.

### Skills

- Claude skills too large to copy, such as a skill installed with
  `git clone` or one bundling its own documentation, no longer fail every
  turn with *A selected Claude skill file could not be revalidated*. Small
  skills are still copied for each turn; larger ones keep their checked
  `SKILL.md` and link to their folders, so the agent reads files such as
  `./wiki/` from where you installed them. Version-control folders like
  `.git` are never included.
- Large skills Inertia finds on its own are offered to Claude too, instead of
  being left out silently.

### Security

- Chats no longer start on Claude Code older than 2.1.309 or OpenCode older
  than 1.18.22. Older Claude Code ignores the restrictions Inertia sets and
  can write outside the project; older OpenCode lets a website install
  packages through its local server.
  **Settings → Agents** shows *Update required* with the installed and
  required versions, and the composer shows *Update needed* on every route
  for that agent, API keys included, until you update it and refresh.
  Inertia never starts the old version for sign-in, models, usage, skills or
  terminal resume, and still offers its update.

### Chats

- Scrolling up through an answer, while it streams or after it finishes,
  leaves you where you stop. Before, stopping anywhere near the end pulled you
  back to the bottom less than a second later. Scrolling back to the very end,
  **Jump to latest**, End or sending a message follows new messages again, and
  coming back to a chat restores the row you were reading.
- Opening or closing a tool's output or an agent's steps at the bottom of a
  chat keeps following new messages instead of showing **Jump to latest**.
- **Compact and send** is offered only once the chat has a provider session
  to compact. When the chat cannot be compacted, for example because its next
  turn starts a new session after you changed the model backend, the draft
  stays with **Send without compacting** instead of Enter failing every time.
- **Send now** on a queued message waits while the chat compacts. One pressed
  just as compacting started is sent when it ends, instead of being dropped.
- After you press End, dragging the scrollbar, a search result, the minimap,
  **Load earlier messages** or another chat no longer hides **Jump to latest**
  or pulls the chat back to the bottom while you read.
- Switching away right after sending no longer brings you back to an older
  reading position instead of your new message.

### Chat windows

- Closing a chat's own window with its title-bar button, Alt+F4, the taskbar
  or Ctrl+Shift+W (Cmd+Shift+W on macOS) hands its terminals back to the main
  window, as **Return** and **Close** do, instead of stopping them about 30
  seconds later, as long as the main window has room for them. The same
  applies to a chat window whose page crashed.
- The main window takes back a closed chat window's terminals before it
  updates its window list, so no stale terminal tabs are left behind. When it
  has room for them it keeps them running in the background until you open
  that chat's terminal. If it is already at its terminal limit (four per
  window) or the local service is offline, they stop after 30 seconds unless
  you open that terminal, and Diagnostics records it.

### Linux

- Minimize, maximize and close sit inside Inertia's header, in the main
  window and in a chat's own window, instead of in a separate system title
  bar above it. They follow the app theme, and buttons placed on the left by
  your desktop keep clear of the sidebar.
- A Linux app update no longer reports a failed stop when Inertia's process
  guardian had already exited cleanly.

### Agents and Inertia tools

- An agent can make up to 1,024 calls to Inertia's own tools (Browser, chats)
  in one turn, up from 128, which long Browser checks used up. When the
  allowance does run out, the agent is told a retry won't help until the next
  turn.

### Accounts and API keys

- A project's spend limit now also caps Claude chats on an Anthropic API key.
  Since 0.0.79 those chats ran without the limit.

### Agent instructions

- When reading Codex's configuration fails or takes over three seconds,
  Inertia leaves your own Codex developer instructions in place and sends its
  chat instructions with that message instead of replacing yours for the
  session. Diagnostics notes when this happens.

### Stop, restart and providers

- A turn that ends on its own or fails while its agent process can't be
  confirmed stopped now says in the chat that the process may still be
  running, as a stopped turn already did.
- When the local service has repeatedly stopped without its processes being
  confirmed stopped, **Restart** retries that cleanup first and starts a new
  one only once it succeeds, instead of starting another beside them.

### Usage

- A failed **Refresh usage** is reported once, in the Usage panel, instead of
  also as an app-wide error. The usage clock stops while the window is hidden
  and catches up when you come back.

### Updates

- A finished update in the sidebar strip, such as *Codex updated* or
  *downloaded · Restart*, stays for its full five seconds with reduced motion
  on or after the window was hidden, and waits while you point at it or focus
  it.
- The refresh icon no longer jumps when its wind-up turns into a spin or stops
  abruptly when it coasts to rest.
- Quitting while an update is being prepared no longer hangs. Inertia exits
  when the shutdown deadline passes and records that cleanup wasn't confirmed.

### Dependencies

- Updated the Claude Agent SDK to 0.3.314 to match Claude Code 2.1.314. The
  hook and skill-shell restrictions Inertia sets for every Claude turn are
  honoured by Claude Code 2.1.309 or newer, which is now the minimum. When
  your organization requires Claude Code's sandbox and it can't run on your
  computer, the chat now says so instead of showing a generic failure.
- Private Connect saves its encrypted state with Electron's asynchronous
  secure storage, ahead of Electron 46 removing the synchronous one. Existing
  pairings keep working.
- Updated Electron to 45.1.0, with Chromium 156.0.8078.49 and Node 24.22.1.
- Updated the Agent Client Protocol SDK used by Cursor and Kimi to 2.1.0. A
  usage update with a negative or fractional token count is now skipped
  instead of failing the turn.
- Updated the Anthropic SDK to 1.3.0, now licensed Apache-2.0; the
  third-party notices include both its Apache-2.0 and earlier MIT terms.
- Claude chats in Plan mode ask before running commands again. Claude Code
  lets its auto mode classifier approve planning commands by default whenever
  auto mode is available, which skipped Inertia's approval.
- On an API-key backend, Claude's Monitor tool can no longer run commands that
  print the key, as Bash and PowerShell already could not.
- Codex chats on a custom or API-key backend keep working with Codex 0.166,
  which refuses a chat whose backend was not chosen when Codex started.
- OpenCode installed with Homebrew no longer shows an update to OpenCode 2,
  which Inertia does not support yet; Homebrew only offers 2.x now.
- An expired Antigravity sign-in now shows the Connect prompt instead of a
  generic error.
- Updated the OpenCode SDK to 1.19.5, the MCP SDK to 1.32.2, lucide-react to
  1.64.0, morphicons to 2.0.2, the virtual list to 3.14.24, the accessibility
  reader to 0.15.4, oxlint to 1.90.0 and the Babel parser to 7.29.12.

## 0.0.80 — 2026-10-28

A chat's own window with the main window's tools, an agent Browser with its
own viewport and screenshots, a Stop that always finishes, leaner agent
instructions, and a larger app icon.

### Chat windows

- A chat opened in its own window now has the main window's panels (Plan,
  Goal, Agents, Changes, Files, Attachments, Usage and Terminal), composer
  presets, the branch strip, the chat menu, Git actions and your keybindings.
  Settings, sign-in, new chats and Diagnostics open in the main window.
- A chat's terminals keep running when you open it in its own window or bring
  it back, including dev servers and resumed agent CLIs.
- Duo, the compact-on-return setting and narrow window headers work in a
  chat's own window, a revise there no longer moves the main window's chat,
  and its terminal is no longer attached twice.

### Browser agent

- The agent's Browser has its own viewport: Fit, Desktop, Tablet, Mobile or a
  custom size, with a light or dark colour scheme, chosen from the panel.
- Screenshots reach Claude and Codex models that accept images, after your
  approval in Supervised mode. A page showing a secret field is never sent.
- New hover, select and logs tools; console text is marked as untrusted page
  data for the agent.
- The first navigation in Supervised mode no longer fails.

### Stop, restart and providers

- Stop always finishes, and pressing it again forces it. "Stopping" appears
  only when you stopped the turn.
- Refresh and automatic rediscovery bring a provider back after a crash, a
  CLI update or a sign-in.
- The local service can be restarted from the banner on every platform, and
  Quit always exits.
- When the local service can't start for a safety reason, the banner shows
  that reason and what to do, instead of a Restart that would fail again.
- A quiet agent shows "No output for N min" after three minutes of silence,
  counted again after the computer sleeps.
- On Linux, chats no longer get stuck on "Stopping", and on macOS a turn that
  ran a command no longer ends in "The local runtime crashed".
- After a stop whose cleanup couldn't be confirmed, Diagnostics shows
  "Provider cleanup unconfirmed" instead of waiting on it.

### Agent instructions

- Inertia's instructions go to each agent session once instead of with every
  message, tool descriptions are shorter, tool errors say what to do next,
  and the agent knows its chat's id.
- Agents are again told that "[redacted]" hides a secret they must never
  type, and to use the Inertia Browser rather than Playwright.
- Imported CLI chats get the Build-mode instructions on their first Inertia
  turn, and a Claude chat gets Inertia's instructions again after a manual
  compaction that ran without them.
- The sidebar update button no longer stays on "Checking for updates…".

### Look and feel

- A larger app icon: the white Inertia figure without a tile, with a thin
  graphite edge so it reads on light taskbars, docks and panels. The sidebar
  and welcome screen use the new mark with a larger wordmark.
- The Inertia mark stays visible in Windows High Contrast.

## 0.0.79 — 2026-10-27

API key chats that work end to end, a readable selection highlight in dark
mode, and a composer with room at the bottom.

### Accounts and API keys

- Chats on an Anthropic or OpenAI API key now work. Since API keys arrived in
  0.0.77, a message on a key failed at once with "The exact provider
  installation does not attest 'reasoning'", because Inertia only allowed
  what its short model test had checked. A key on the official address now
  gets everything the agent itself supports there: reasoning levels, plan
  mode, images, file tools, skills, goals, **Compact and send**, and
  follow-ups that continue the same session, also after the agent updates.
  Account-only features such as quota windows and fast mode stay with your
  subscription. Inertia's own tools (the Browser, chat orchestration and HTML
  pages) are not available on a key.
- Third-party compatible backends keep the stricter rule: only what their
  model test confirmed.

### Look and feel

- Selected text is clearly visible in dark mode. The highlight follows your
  colour theme, in the app and in the file editor, and terminal selections
  are brighter in every dark theme.
- The composer's bottom row has the same breathing room as its top, so the
  branch label no longer sits against the rounded corners.

## 0.0.78 — 2026-10-27

A calmer, more polished look across the app, a sidebar strip that says what
is updating, Compact and send for large API-key chats, faster deletes and
streaming, and Electron 45.

### Look and feel

- The sidebar has a faint grain, the selected chat sits on a raised tile, and
  the sidebar glides closed instead of snapping. Only states that need you
  stay coloured: Completed keeps its green check with quieter text.
- The aurora brightens while an agent works and warms toward amber when
  something needs you. Once per launch it fades in and the first chats rise
  into place.
- Replies render their Markdown while they stream, paragraph by paragraph, so
  nothing jumps when the turn ends. Code reads at full contrast, and
  narration, activity and summaries share the answer's left edge.
- The transcript fades into the composer, **Jump to latest** floats above it
  without moving the chat, and the minimap marks where you are. Turns that
  changed no files no longer say "0 files changed".
- The thinking strip has a calmer shimmer, still led by the brain icon, and a
  message you send rises into place.
- In light mode, menus, the palette, dialogs, toasts and the composer sit on
  white with a little more lift. Added and removed lines are green and red
  everywhere, and the dark diff is easier to read.
- Settings sections are cards with clear headings. Empty states are centred
  and quiet, toasts ease in, and the right panel's content slides in as it
  opens.
- The composer's usage display shows the ring once instead of repeating its
  number beside it.
- A Duo judge chat opens on a **Comparing A and B** card instead of the raw
  prompt, with the full brief one click away.
- The desktop mascot's bubble uses Inertia's colours and fonts, with readable
  contrast everywhere.

### Updates

- A strip above the sidebar footer says what is updating as it happens, such
  as "Downloading Inertia… 42%", "Updating Codex… 1 of 3" or "Preparing
  Inertia to restart…". Successes fade out after five seconds; warnings and
  failures stay until you dismiss them. Click it for each item's result and a
  link to **Agent settings**.
- The update popover lists every release you skipped, not only the newest,
  and its header says how many releases behind you are.
- The refresh icon winds up and coasts to rest instead of snapping, and spins
  only while Inertia checks for its own update.
- Bold text in release notes no longer breaks onto its own line.

### Chats

- Come back to a chat of 200K tokens or more on an Anthropic or OpenAI API
  key after its prompt cache has expired, and the send button reads
  **Compact and send**. It summarizes the history first, then sends your
  message, so later turns cost less. Enter follows the button. Press
  **Full history** beside it to send this message with the whole history
  instead.
- If compacting fails, nothing is sent. Your draft stays, with
  **Send without compacting** and **Try again**.
- The timeline shows one line, such as *Compacted on return · 252K → 18.3K
  tokens*, and the usage meter says when the prompt cache expires or expired.
- Turn the offer off in **Settings → Chats → Compact large API chats when you
  return**.

### Accounts and API keys

- An Anthropic API key, or a custom backend on the Claude harness, can keep
  its prompt cache for **1 hour** instead of 5 minutes. It costs more to write
  and less to resume after a break.

### Usage

- **Refresh usage** in the Usage panel answers in a second or two: it reads only
  the provider's quota instead of checking the CLI again first. The button
  says **Refreshing…** while it waits, and a failed read now says so instead
  of doing nothing.
- Claude quota stays current during long sessions. It is read while turns are
  running whenever it would otherwise go stale, and a few seconds after each
  reset.
- A window whose reset has passed shows **Reset** with a muted bar until new
  quota arrives, instead of the old percentage.
- When a provider doesn't report token totals, the Usage panel shows one
  plain line instead of four "Unavailable" cells, and Requests becomes the
  main number.

### Performance

- Deleting a chat or project no longer stalls the app for seconds on a large
  database: the turn columns of activities, messages and reasoning rows are
  indexed, and three superseded indexes are dropped.
- A long reply streams more smoothly: the chat workspace no longer re-renders
  on every scroll event, the live thinking line parses only the new reasoning
  instead of the whole turn, and typing in the composer renders it once per
  keystroke.
- The sidebar stays still while you scroll inside a row and while agents start
  and finish commands.
- Idle usage-limit checks start the provider CLIs less often: every 3 minutes
  at first, then up to every 30 minutes while the limits do not change, and
  not at all while no window is connected. A reading older than five minutes
  shows as "Cached · updated N min ago", and usage is read again as soon as a
  window reconnects.
- On Linux, each agent, terminal and Git process is watched at 500 ms instead
  of 50 ms once it has started, and its exit is still seen within milliseconds.
- The hourly backup is skipped when nothing changed since the last one, and a
  command whose bounded output stopped changing is no longer re-saved and
  re-sent every 64 ms.

### Diagnostics

- A Claude turn that ends because the account hit its usage limit while a
  follow-up was pending now says so instead of "Claude cancelled an accepted
  follow-up", and no longer records a turn failure.
- Quiet turns are recorded in Diagnostics only after ten minutes of silence,
  as one record, with system sleep excluded, so routine waits no longer push
  real failures out of the journal.
- Runtime stderr lines that Inertia does not recognise are recorded by kind
  (Node warning name, stack frame, Chromium log level, SDK warning) instead of
  only being counted; their text is still never stored.
- Failed-command incidents record the command type.
- New chats that are not saved yet no longer send a queue request that the
  runtime must reject.
- A message queued from another window or by a watcher now appears in an idle
  chat as soon as the runtime reports it.
- Repeated or empty Codex diff updates no longer add duplicate activity rows.
- On Windows, an error about releasing Inertia's runtime helper now says why
  the release failed, instead of only that it "could not be aborted".

### Dependencies

- Updated Electron to 45.0.0, with Chromium 156. It keeps the eMudhra
  certificate fix from 44.9.3. Windows builds no longer ship `dxil.dll`, which
  Electron 45 dropped.
- Updated the Agent Client Protocol SDK used by Cursor and Kimi to 2.0.1. The
  protocol they speak is unchanged.
- Updated the Claude Agent SDK to 0.3.309, the OpenCode SDK to 1.19.4,
  electron-builder to 26.18.0, esbuild to 0.28.2, lucide-react to 1.61.0,
  the virtual list to 3.14.22 and the accessibility reader to 0.15.3, whose
  Linux build now also loads on RHEL 9 and Debian 12.
- `@napi-rs/canvas` stays at 1.0.11: 1.0.12 and 1.0.13 crash the app on Linux
  because their font code clashes with Electron's own copy.

## 0.0.77 — 2026-10-25

Any agent as a watcher with the access you choose, API keys beside your
provider accounts, and an interrupted agent update that no longer blocks the
others.

### Watcher

- Choose the watcher's access when adding it: **Read-only** by default, or
  chat access with its own mode, access, reasoning and speed.
- Every agent can be a watcher. When you choose a route, the dialog says how
  strictly that agent keeps a read-only watcher read-only.
- Read-only checks on Claude Code no longer stop because of its plan mode.
  A declined command tells the watcher why, and a check stops after five
  declined requests.
- A plan from the watcher becomes a finding, and watcher notes ask the main
  agent to act on them.

### Agents

- An update interrupted when Inertia closed now blocks only the agent being
  updated. It shows **Recovery required** until a restart verifies its
  installation, and the composer explains this without offering **Refresh**.
- Proof that the interrupted update stopped is saved before Inertia lets go of
  the cleanup record, so a failed check can retry after another restart.
- A signed-out agent can finish recovery and then asks you to sign in. One
  that answers but cannot run for another reason stays in recovery.

### Chats

- Copy and Snooze submenus stay open while the pointer crosses the gap from
  their chat-menu row into the submenu.

### Security

- Cursor and Kimi's local tool-bridge credentials stay out of replies,
  reasoning and diagnostics when another credential shares part of their value
  or overlaps their start or end, including responses split across updates.
- HTTP request parsing and URI/IP validation libraries are updated to patched
  releases, along with the affected development dependencies.
- CI and release builds run on Node 22.23.4 with its October security fixes,
  and electron-updater is updated to 6.8.11, which refuses missing or
  path-valued cached update file names.

### Accounts and API keys

- Use your API credits beside your account. **Settings → Agents → Accounts
  and API keys** shows each agent's sign-in state and its API keys, and
  **Add API key** sets up an Anthropic or OpenAI key in one step: Inertia
  stores it in your system's vault, checks the key and turns the route on;
  each model is tested the first time a chat uses it. Claude Code can also
  sign in for API billing.
- A key route works without the account. The model chooser offers it as
  soon as the agent is installed, labels it **API key**, and judges each
  model on its own test. Replacing a key keeps the route and your chats.
- Tests show each model's result and the reason for a failure. Evidence
  lasts seven days, renews in the background after a day, and a stale
  route is re-tested right before launch instead of refused.
- Custom backends get field-level validation, the key at creation, the
  effective address, an **Allow private network addresses** switch, and
  **Discover models** from the endpoint. A Claude-harness backend without
  a credential is refused everywhere, so the account's token never reaches
  another host.
- Checking a key falls back to testing the route's primary model when the
  endpoint offers no model list.
- On a Claude Code key route, the key is masked in replies, tool output and
  errors, and commands that would print it or the whole environment are
  declined.
- Cursor and Kimi Code usage no longer reads from those CLIs' credential
  stores and shows as not reported. Inertia no longer ships the native
  Keychain binding or the TOML parser that this needed.

## 0.0.76 — 2026-10-23

Tasks that follow the agent without marking your work done for you, a more
dependable Duo judge, and Claude's own agents, skills and instructions.

### Tasks

- A handed-off task shows its chat's status, including **Needs your OK**,
  **Asked you a question**, **Hit a usage limit** and **Ready for you**.
  Finishing an agent turn leaves the task open until you mark it done.
  Tasks that need you appear first, and the sidebar shows their count.
- Start an agent without leaving Tasks. **Open chat** takes you to its work,
  and the chat's **Task** link brings you back. Failed, stopped or archived
  hand-offs offer **Try again** or **Hand off again**, creating a fresh chat
  while keeping the old one.
- Set a due date with a keyboard-accessible calendar, **Today**, **Tomorrow**
  or **Next week**, and an optional time. The list shows timed due dates,
  overdue tasks and high-priority flags.
- Tasks follow the sidebar's project, including unassigned tasks; new tasks
  inherit the selected project. In narrow windows, the detail card opens as
  its own view and returns you to the list when closed.
- Open Tasks with **Cmd/Ctrl+T**, or choose **Add a task** in the command
  palette. Use arrow keys to move through tasks, **Space** to complete,
  **Enter** to open, **F2** to rename and **Delete** to remove with Undo.
- **Clear done** removes only the completed tasks you saw when choosing it.
  Failed deletions restore the rows, rejected edits restore the saved value,
  and the 200-task cap counts open tasks only. Older completed tasks make
  room when the stored list fills up.

### Duo

- The judge no longer refuses to start just because another chat is working
  in the same folder. If a terminal, run or review holds the folder, it waits
  and retries automatically. A failed start or comparison explains its cause.
- Both chats show the judge's state and offer **Retry**, **Cancel judge** or
  **Open judge**, including in separate chat windows. When the verdict is
  ready, **Read verdict** lets you open it when you choose, without switching
  away from your work automatically.
- Failed or interrupted comparisons no longer leave chats stuck behind a
  deletion guard. Cancelling a Duo while its chats are starting finishes
  cancelling once they settle.
- The judge receives each chat's working folder and changed files. Long
  results keep their beginning and end, shorter results leave room for the
  other chat, and incomplete results are identified.
- **New duo** uses consistent A, B and judge names, prefers different ready
  providers or models, and stacks the two chat settings in narrow windows.
  Starting with missing information focuses the field and explains it.

### Claude

- Claude can use your user and project agents and skills, including skills
  that delegate to an agent, and follow your user and project `CLAUDE.md`
  instructions and user rules. Symlinked skill and agent folders are
  supported; repository links must stay inside the repository.
- Claude still ignores `settings.json` files and user MCP servers. Imported
  agents cannot add hooks, MCP servers, permission overrides or agent memory.
  If extra skills cannot be loaded, the turn can continue with the skills
  you selected.

### Chats

- Reopening a chat restores the remembered reading position reliably on
  slower machines.
- **Jump to latest**, search results and other explicit transcript navigation
  stop an older scroll restoration from pulling you back into history.

### Dependencies

- Update the Claude Agent SDK to 0.3.303, OpenCode SDK to 1.19.3, ACP SDK to
  1.9.0, keyring to 2.1.2, React Virtual to 3.14.21 and Lucide to 1.59.0.
- Update electron-vite to 6.0.0 and adapt the build configuration to its
  supported dependency externalization options.

### Release verification

- Windows upgrade checks wait for the initial agent discovery and model
  catalog, then require a catalog read by the current process before proceeding.
- Keep the full 12,000-file checkpoint validation in the native performance
  gate, alongside a small line-ending regression in the ordinary test suite.
- Retain bounded shutdown-owner diagnostics if the delayed-answer transcript
  scenario fails during cleanup.

## 0.0.75 — 2026-10-22

Security updates for Electron and for agent CLI updates, a clean start after
Linux runs out of memory, and a read-only watcher that can review a chat while
it works.

### Security

- Updated Electron to 44.9.3. It distrusts the compromised eMudhra
  intermediate certificates (GHSA-jr5w-w6x2-84p9, high severity), which
  someone able to intercept your network traffic could have used to pose as a
  site Inertia connects to. It also brings upstream security fixes for
  Chromium, V8, Skia, ANGLE and PDFium.
- Agent CLI updates installed from inside Inertia now wait until a release
  has been public for at least 72 hours, and skip releases the publisher has
  withdrawn, so a hijacked release isn't installed the moment it appears. If
  Inertia can't confirm a suitable release, it doesn't update and tells you
  why.

### Reliability

- If your computer runs out of memory and closes Inertia on Linux, Inertia
  now checks that everything from the closed session has stopped and starts
  normally, without moving files by hand. If it still can't confirm that,
  restarting your computer clears it.

### Watchers

- Add a read-only second agent beside a chat with **Add a watcher…** in the
  chat's actions or on its **Work** tab row, or **Add a watcher** in the
  command palette. Choose a **Reviewer**, **Scope guard** or **Explainer**
  preset, a ready Claude Code, Codex or OpenCode route, optional instructions
  of up to 2,000 characters, what the watcher sees and its budgets. **Review
  the last turn now** checks the latest turn right away.
- The watcher works in a dock beside the chat. Its bar names the chat and
  shows the agent, the preset and what the watcher is doing, with **Check
  now**, or **Resume** while it is paused. Its menu holds **Pause**, **Review
  the last turn**, **Open watcher chat**, **Send findings automatically**,
  **Hide from paired devices** (with Private Connect), **Collapse** and **Stop
  watching…**, then the checks left this turn, the events waiting, the last
  check and the tokens the watcher has used.
  A collapsed dock leaves a slim handle at the chat's edge, and the **Work**
  tab nests the watcher under its chat; both show how many findings are new.
- The watcher checks when a turn starts or ends, a file change finishes, the
  plan changes or an error occurs, and after several finished tool calls or
  commands, never on streaming text. It waits at least 45 seconds between
  checks by default, and longer late in a long turn so its checks, 30 per
  turn by default, last the whole turn. Quiet checks fold into one receipt,
  such as **Checked 3 times · 9:04–9:12 PM · nothing to report**, and send no
  notifications or sounds. **Check now** runs even when nothing is new.
  Inertia keeps the newest 500 checks of each watcher.
- The final check of a turn includes the turn's unified diff, or the changed
  paths when the diff is unavailable, and says so when Inertia couldn't
  capture the turn's changes. Each check reminds the watcher of its earlier
  findings in the same turn, and a finding that a later check reports fixed
  is marked **resolved in check *N***.
- A finding stays in the dock until you choose **Send** or **Dismiss**.
  **Send** queues the note for the main chat's next turn, after your own
  queued messages; **Steer now** delivers it into a running Claude Code, Codex
  or OpenCode turn. The main chat shows a **Note from watcher** divider, and
  the note is never presented as your words.
- **Send findings automatically**, off by default, sends each finding as soon
  as its check ends, the same way as **Send**, and the main agent is told that
  you didn't choose to send it. It never steers a running turn or takes the
  last place in the main chat's queue, and a finding from a turn that a
  watcher note started waits for you.
- The watcher stays read-only: it runs in Plan mode with Supervised access
  that can't be changed, and its approval requests are declined automatically.
  A started edit stops the check, and a second edit attempt in a turn pauses
  the watcher. On Claude Code and OpenCode it runs commands from a read-only
  allowlist, such as `git diff`, `rg` and `cat`, without asking, and Inertia
  declines any other command that reaches it; Claude Code also runs the
  commands its own plan mode treats as read-only, and Codex keeps its own
  read-only sandbox. If files change during a check in which the watcher
  started an edit or ran a command outside the allowlist, and no running agent
  accounts for them, the watcher pauses and lists the paths.
- Each check uses the watcher's own account. When its checks for a turn run
  out, the watcher pauses and still makes a final check when the turn ends;
  when its account reaches a usage limit, it pauses without affecting the
  main chat. Archiving either chat pauses the watcher, and it can't resume
  until that chat is unarchived.
- On Private Connect, a watcher is visible wherever the chat it watches is,
  unless you hide it from paired devices. Stopping a watcher turns it into an
  ordinary chat, and deleting the main chat detaches its watcher. See
  [Watcher](docs/user/watcher.md).

### Chats

- A chat opened in its own window now shows and answers a context request
  that names one source chat; other requests still go to the main window.
  Focus returns to the message box when the request card closes.

## 0.0.74 — 2026-10-20

- **Copy** and **Snooze** in a chat's actions menu open right beside their
  row again and stay open while you move into them. Since 0.0.72 they opened
  far down and to the right and closed as soon as the pointer left the row.

## 0.0.73 — 2026-10-19

Open a chat for any folder straight from a terminal, send a queued message
while the agent is still working, and see the turn index and side panel tabs
again.

### Chats

- The turn index beside a conversation shows its markers all the time again,
  instead of only while the pointer is over it.
- **Send now** on a queued message works while the agent is working. For
  agents that take messages mid-turn (Codex, Claude and OpenCode) it hands the
  message and its images to the running turn, the same as pressing Enter. If
  the agent does not take it, the message stays queued for the next turn; if
  Inertia cannot tell whether the agent received it, it is held for you
  instead of being sent twice. For other agents the button now looks
  disabled while they work.
- The **More tools** tray stays open or closed in every chat, split pane and
  window at once, and its icons no longer slide under the context ring when
  the composer is narrow. In the narrowest composer an open tray takes the
  place of the model and settings buttons until you close it.

- A new chat no longer offers **Load earlier messages** from the chat you
  were in before.
- The brain icon is back to the left of **Thinking**, inside the same shimmer,
  and beside the finished **Thought for** label.
- Settings › Appearance explains why **Muted colours** is unavailable until a
  custom colour is chosen.
- Clicking **Copy** or **Snooze** in a chat's actions menu opens its submenu
  again; the click used to close the submenu that hovering had just opened.

### Usage

- Claude's 5-hour and 7-day usage updates as soon as a turn starts. Current
  Claude Code reports usage per window, and Inertia ignored that report, so
  the usage panel only caught up after the turn ended or while Claude was idle.

### Access modes

- Codex's **Auto-accept edits** now asks before running commands, like Claude,
  Cursor, Kimi Code and OpenCode: file changes inside the project are approved
  for you, and commands, wider write access and network use still ask. Choose
  **Full access** to let Codex run commands without asking.
- Antigravity cannot pause for approval, so **Supervised** is unavailable for
  it and runs as **Auto-accept edits**, which edits files and refuses
  commands. The access menu shows this instead of a Supervised mode that would
  have let Antigravity edit files without asking.

### Side panel

- The tab you are looking at always shows its label. When the tabs do not
  fit, scrolling the row no longer hides the active tab, a tab that is
  hidden at the edge can no longer be clicked by mistake, and the active tab
  comes back into view when its count badge appears.

### Terminal

- Run Inertia with `--new-chat` to open a new chat for the current folder, or
  `--new-chat` followed by a path for another one. A folder inside a project
  opens that project; a new folder is added as a project first. This also
  works when Inertia is already open.
- Started from a terminal on Linux or macOS, Inertia gives the terminal back
  straight away and keeps running on its own. Add `--foreground` to keep it
  attached.

### Linux

- Taking a reviewed screenshot of a whole screen no longer leaves a maximized
  Inertia window at its smaller size.

### Dependencies

- React 19.3.1, lucide-react 1.57.0, @tanstack/react-virtual 3.14.20,
  morphicons 2.0.0, the Claude Agent SDK 0.3.301, the OpenCode SDK 1.19.2, the
  Anthropic SDK 0.135.0, Playwright 1.64.1, Vitest 5.0.5 and happy-dom 21.0.3.

## 0.0.72 — 2026-10-18

Keep a to-do list and hand any task to an agent, watch plan steps complete as
the agent reports them, and get short chat names automatically. Turns start
faster, a message sent as the agent finishes is never lost, and the desktop
mascot follows several chats at once.

### Tasks

- **Tasks** is a plain to-do list on its own labelled row at the top of the
  sidebar, under **New chat**, and in the command palette (**Open tasks**).
  Each task has a note, a due date and a priority; urgent tasks come first,
  and finished tasks fold behind **Done**.
- Open a task and choose **Hand it to an agent**: pick the provider, model,
  reasoning effort, speed and a project or any folder, then **Start**. Inertia
  adds the folder as a project if needed, opens a chat there with the task's
  title and note as the first message, and the task row shows whether that
  chat is working, needs attention or is done. Deleting the chat unlinks the
  task.
- When **Start** or the folder picker fails, the task shows the error instead
  of doing nothing. A task deleted while its chat is being created no longer
  leaves an empty chat behind, and when the first turn cannot be queued the
  task's message is still saved in its chat.

### Chats and turns

- A visual reply and the answer that follows it arrive together: the text
  streams directly under the page, and the view lands on the page.
- A message sent as the agent finishes is never lost or merged into the
  answer. The answer ends where the provider ends it, the reply to your
  follow-up is its own row after your message, and a follow-up that got no
  reply because the turn stopped or failed is shown as unanswered. A
  follow-up the provider did not confirm before the turn ended starts the
  next turn, so nothing is dropped and nothing runs twice.
- The composer is usable again as soon as a follow-up is acknowledged, and an
  unsent draft keeps its files when a turn starts.
- A provider handoff or a referenced chat now carries who wrote each message
  (provider and model), turns that did not finish, the changed files and the
  last commands of the final turn, in a smaller packet. Agents can read one
  earlier turn at a time in full through the context tool, and references are
  re-sent when a fresh session restores the history.
- Copying an answer gives plain text without the quote bar: quotes become
  paragraphs, lists keep their bullets and numbers, and tables are separated
  by tabs.
- The app looks quieter: one set of text sizes, corners, lines and colours, no
  card behind the chat, your messages as one right-aligned bubble, turn
  details in a footer that appears on hover, and a failed turn folded to one
  row with its details behind it.
- **Cmd/Ctrl+W** closes the focused panel's tab and **Shift+Cmd/Ctrl+W** now
  closes the window.

### Plans

- The Plan tab marks steps as each provider reports progress: Claude's
  checklist tools, Codex's plan updates, Cursor and Kimi Code plan entries and
  OpenCode todos. Inertia shows exactly what the provider sends and does not
  guess from tool activity.
- The plan document stays while its steps complete in the following turns, a
  Codex plan now has steps and an **Implement** button, and cancelled steps
  show as cancelled instead of failing a Cursor or Kimi Code run.
- **Implement** and **Refine plan** are disabled while the agent workflow
  loads, so pressing **Implement** right after the plan turn no longer fails
  with "Stop the active run or review before changing its agent
  configuration."
- A long chat no longer loses its connection, with an "unreadable response",
  when its newest plan is older than the loaded history. The plan document
  still shows in that case, and plans from older pages stay out of the
  imported-history box.

### Chat titles

- A new chat is named right away from the first line of your prompt, without
  skill tokens, code or URLs, cut to six words. The same applies to the first
  Private Connect prompt in an untitled chat.
- After the first turn, the chat takes the provider's own short title when
  one exists: Claude and OpenCode already generate one, at no extra cost.
  Codex has none, so Inertia makes one small, read-only request on the chat's
  model at low effort, on your account, as Codex's own terminal app does.
  Cursor, Kimi Code and Antigravity keep the name from the prompt.
- A rename always wins, and chats started from a task or created by an agent
  keep their names, even after the task is deleted. Opening a rename and
  leaving it unchanged no longer puts the old name back over a title that
  arrived meanwhile. **Regenerate title** uses the same rule as a new chat,
  and automatic naming leaves its result alone.

### Mascot

- The mascot speaks in the agent's own words: its latest sentence, the plan
  step, or a short summary of the tool at work, and for a question, an
  approval or a failure, the question, the command or the real error.
- With several chats it shows the one that needs you most and lists up to
  five others as rows you can click. A chat with no updates for ten minutes
  says so.
- Hiding the mascot lasts for the session. **Unhide** in Settings, or **Show
  mascot** in the Window menu on macOS and Linux and in the Dock menu on
  macOS, brings it back. Escape no longer turns the feature off, and on macOS
  the mascot stays when the main window closes.
- Shorter labels fit beside the chat picker with every font: **Work failed**,
  **Ready**, **Reconnecting** and **Input needed**.

### Windows, macOS and Linux

- On Windows the window has a transparent title bar with the native window
  buttons; Linux keeps the native frame.
- On Windows, reading Codex's details no longer times out on a slow machine:
  a forced stop of the reading process gets the whole close time instead of
  2 seconds.
- On Linux, a fast command no longer waits about a second for a process
  guardian that has already exited.

### Performance and updates

- A turn starts faster on every provider: the message is shown before any Git
  work, the checkpoint is made as the turn starts, folders outside a
  repository skip Git, and the process guardian wakes when the command exits
  instead of polling. On a small repository the composer clears in 5 ms
  instead of about 1.9 s.
- Secret scrubbing of long commands, before they go to another provider or
  the context tool, takes linear time; a 32 KB command took about 0.9 s.
  Claude chat titles are read from the chat's own project folder instead of
  every Claude project.
- **Update everything**: when updates are available, the update control in
  the sidebar offers Inertia and every installed provider together, for
  example **Update Inertia and 2 providers** or **Update Codex**. The dialog
  lists each update with its versions and says how many running chats will
  be stopped. Inertia downloads the app update first, stops the affected
  chats, updates the providers one at a time and then installs the app. New
  chats, terminals and resumed chats are refused with "Inertia is updating."
  until it is done.
- With **Continue chats after the update** checked (the choice is
  remembered), each stopped chat continues once in its own session after the
  update or the restart, with "Continue from where you stopped.", and its
  timeline names what was updated. Chats waiting for an approval or an
  answer and archived chats are not continued, and a chat with a queued
  follow-up sends that follow-up instead. Builds that cannot install the app
  in place, which includes the current unsigned macOS and Windows builds,
  update the providers and link to the release page.
- Startup: the runtime starts before the window, background work waits until
  the window has connected, and unchanged state is not sent twice. On the
  development Mac the first transcript row shows about 570 ms after launch
  instead of about 680 ms, and with a 3,000-turn chat on a fresh profile
  575 ms instead of 875 ms.
- Usage, Limits, Daily work, Tasks, the terminal and the model chooser no
  longer wait 300 ms on first open: they open in 14 to 55 ms instead of 314
  to 355 ms. A detached chat window shows its transcript in about 190 ms
  instead of 490 ms.
- A Git refresh runs 7 Git processes instead of 10, and the Changes panel
  opens in about 1.1 s instead of 1.4 s.
- Each provider shows as soon as its own check finishes, checks allow more
  time on a slow machine, a model list read that timed out is retried in the
  background, and models stay visible when only the usage read is late. With
  a test Claude ten times slower than normal, Claude now shows as connected
  after about 7 s and gets its models, instead of ending on "Connection
  issue" after about 38 s.
- Scrolling a long chat redraws rows at once only when the view reaches rows
  that are not drawn yet, reuses formatted Markdown and highlighted code when
  rows come back, and estimates row heights from the real text size. Missed
  screen refreshes while wheel scrolling fell from 3 to 4% to under 2%, and
  while dragging the scrollbar down a 300-turn chat from 12% to 2%.
- Scrolling up near the top of a chat loads older messages by itself and
  fetches the page before it in advance; **Load earlier messages** stays for
  keyboard use.

### Providers and dependencies

- Claude Agent SDK 0.3.296 (Claude Code 2.1.296), the Agent Client Protocol
  SDK 1.8.0 used for Cursor and Kimi Code, and OpenCode SDK 1.19.0 are
  supported. OpenCode 2 is still unsupported.
- Updated Electron to 44.7.1, which fixes Linux crashes without a display
  server or when GTK fails to load and updates Chromium to 152.0.7977.149,
  with lucide-react 1.56.0, zod 4.6.7, @napi-rs/canvas 1.0.11,
  @napi-rs/keyring 2.1.1, smol-toml 1.9.1 and the Anthropic SDK used by the
  provider drift checks at 0.133.0, and vitest 5.0.4, oxlint 1.88.0 and
  happy-dom 20.14.6 for development.
- The list virtualization library stays at its current version: its newest
  releases rewrite the scroll correction long chats rely on.

### Fixes

- Migration 94 (`RecordAgentContextReads`) records the earlier turns agents
  read through the context tool, migration 95
  (`CompactConversationContextTransport`) rebuilds the context packets for
  the smaller transport, migration 96 (`PersistTodos`) stores tasks,
  migration 97 (`PersistRestartContinuationPlans`) stores which chats an
  update stopped and whether each has continued, and migration 98
  (`PersistConversationTitleLocks`) stores which chats keep their own title,
  so a task chat or a regenerated title is not renamed after a restart.
- Database backup checks also verify the context packet triggers that
  migration 95 recreates.
- Quitting no longer hangs when the macOS keychain does not answer: Private
  Connect checks secure storage only when it has been enabled or its settings
  are opened, so a profile that never used it no longer touches the keychain
  at launch.
- Updating Inertia is no longer blocked after Antigravity was updated from
  Inertia: the provider update record now accepts Antigravity.
- The provider notice no longer stays on "Updating provider." after the
  update has finished.
- The README shows the current interface, with new Tasks and Plan views.
- A final review before release fixed follow-ups, **Update everything**, the
  Browser, window startup and crash recovery, dialogs and shortcuts, keyboard
  focus, provider launches and secret scrubbing, checkpoints and Git
  operations, links, the terminal, sleep and clock changes, and long pastes
  and attachments while a turn runs.
- Release only: a release must be on main and must not change a migration
  released in an earlier version, Windows release builds warm Electron before
  the desktop benchmark and skip Microsoft Defender scans of the workspace,
  and Linux runs keep their virtual display alive between launches.
- CI only: the Windows runtime lock ordering test allows 10 seconds for a
  loaded runner, tests skip the system font scan when they load the image
  decoder, the provider settings hover test waits until the row is hovered,
  and a forced Electron fixture close names the exit stages the app reported.

## 0.0.71 — 2026-10-08

Move a chat to another provider without losing its thread, let agents answer
with a rendered page, and keep going after a usage limit by switching provider
in the same chat.

### Chats and providers

- Pick a model from another provider in a chat that already has turns and keep
  going in the same chat. The next message starts a fresh session on that
  provider with the chat's earlier messages (up to 192 KiB) and a list of the
  files its turns changed. A **Context handoff** divider marks the switch, and
  switching back before you send resumes the original session. This replaces
  **Continue in a new chat**.
- **Continue with another model** on a usage-limit row now switches the same
  chat. A scheduled resume is cancelled when the chat moves to another
  provider, and **Snooze until reset** ends when the first message on the new
  provider starts.
- Files changed by turns on another account or endpoint stay out of a handoff,
  like those turns' messages.

### Visual replies

- Agents can answer with a rendered page, such as a chart, table, diagram or
  mockup, shown above their written reply. Codex, Claude, Cursor, Kimi Code and
  OpenCode can use it. Pages run sandboxed without network access, follow the
  app's theme, open full size, and open a link in your browser only when you
  click it.
- SVG and image-map links open in your browser, a page that reloads itself
  keeps its links working, and a failed page reads **Could not render a page**
  in the work log.

### Claude

- A turn no longer ends while one of Claude's background commands is still
  running. When another background task or a watcher finished first, Claude's
  reply to it closed the turn and stopped the remaining command, such as a long
  build, with the turn cut off at "waiting for it to finish".
- A Fast session no longer fails when a later turn reports the rate-limit
  cooldown, and organization configuration problems at startup are explained.
- Inertia asks Claude Code to save its session before the turn ends, so the
  next turn can continue from it.
- A turn that delegates to an in-process teammate stays open until the
  teammate finishes.

### Codex

- Questions with up to twelve options or longer descriptions are shown instead
  of failing the turn, and form or user-verification requests from MCP servers
  are declined instead of failing it.
- A turn that ends while a sub-agent still runs completes once the sub-agent
  settles, and a resumed sub-agent shows as working again.
- A goal started without a budget is confirmed when Codex applies its default
  budget.

### Kimi Code

- Kimi Code shows Moonshot's official mark, and its usage is read from
  `~/.kimi-code` (or `KIMI_CODE_HOME`).

### Windows, macOS and Linux

- On Linux, a background update check no longer rolls back an update that is
  being installed, which made the next launch fail.
- On Linux, an AppImage in a folder you cannot write to starts normally and
  updates manually, process cleanup works without `ps`, and projects on
  filesystems that report no creation time (sshfs, NFS, ecryptfs) can be added.
- On Windows, Inertia also finds CLIs in `~/.local/bin` and `~/.opencode/bin`.
  On Windows and macOS, an unconfirmed quit can be retried instead of leaving a
  hidden process behind.
- Selective revert keeps each file's line endings, with or without
  `core.autocrlf`.
- Cursor sign-in and terminal resume work when the `cursor` editor launcher is
  configured, and fullscreen windows remember their normal size.

### Performance

- Startup no longer loads the image canvas library before it is needed, long
  chats look up their history through an index (52 ms to 1.6 ms at 60,000
  activities), and the composer no longer re-renders on every activity.

### Providers and dependencies

- Codex 0.161.0, Claude Agent SDK 0.3.293 (Claude Code 2.1.293), OpenCode
  1.18.35, Kimi Code 2.1.1, Antigravity 1.3.1 and the current Cursor release
  are supported.
- Updated Electron to 44.7.0, with upstream Chromium, V8 and WebRTC fixes,
  lucide-react to 1.53.0 and the Anthropic SDK used by the provider drift
  checks to 0.132.1, with Playwright 1.64.0 and newer pinned GitHub Actions for
  development and CI.

### Fixes

- Migration 93 stores visual replies.
- Sidebar repository labels and context-sharing labels show the project path
  as you chose it, and Antigravity turns are no longer labelled OpenCode.
- CI only: the stalled ACP cancellation test allows 4 seconds instead of 1 for
  a slow Windows runner to stop the provider's process tree, the report
  scrubbing test allows 1 second instead of 100 ms on a slow runner, and the
  truncated-text preview test waits for its notice instead of the loading
  status.

## 0.0.70 — 2026-10-06

Claude no longer fails a turn that is still answering after background work
finishes.

### Chats and turns

- When Claude ends a reply while a background command and a watcher run, and
  the command finishes first, Claude's answer to that result is kept. Before,
  the watcher ending a moment later could stop Claude while it was still
  preparing that answer, and the turn failed with **Claude Agent SDK exited
  before the parent resumed after delegated work**.

### Providers and dependencies

- Codex 0.160.1, Claude Agent SDK 0.3.291, Cursor, Kimi Code 2.1.1, OpenCode
  1.18.34 and Antigravity 1.3.0 need no change since 0.0.69. No dependency
  update is due.

### Fixes

- CI only: the OpenCode human-wait test allows 1 second of provider silence
  instead of 300 ms, so a loaded runner starting the test fixture no longer
  fails it.
- CI only: the OpenCode isolation test waits up to 10 seconds, instead of
  1 second, for both of its concurrent proofs to start on a slow runner.

## 0.0.69 — 2026-10-06

Kimi Code plan-mode chats keep working after a failed or interrupted turn, the
Plan tab shows the plan as a formatted document, and Inertia no longer treats
the retired kimi-cli as a working Kimi.

### Plan tab

- The Plan tab shows the agent's plan as a formatted document: headings,
  lists, bold and code render as they do in answers, at a readable size,
  instead of one small paragraph of raw markdown.
- The tab's title is the plan's own heading, a long plan opens as a short
  preview with **Show full plan**, and **Copy plan** copies the whole plan.
- Step titles show code and bold instead of raw `**` and backticks. Long steps
  show three lines, and the step in progress shows in full.
- A plan with no steps yet shows the document instead of **No plan yet**.

### Kimi Code

- A plan-mode chat whose previous Kimi turn failed or was interrupted no longer
  fails every retry with **The Kimi ACP connection closed before the turn
  completed**. Kimi reports a resumed session as being in its default mode
  even when it is still in plan mode, so Inertia now selects the chat's mode
  again on every resumed turn.
- Switching a resumed Kimi chat from Plan to Build now leaves plan mode; before,
  the turn could silently stay read-only.
- The old Python kimi-cli is no longer maintained, and its last release only
  prints that notice. Inertia now shows **The old kimi-cli is no longer
  maintained; install Kimi Code with 'npm install -g @moonshot-ai/kimi-code'**
  instead of offering it for chats, and **Update** no longer upgrades a
  kimi-cli installed with uv into that placeholder.

### Diagnostics

- A turn that fails because the provider is not signed in is recorded as
  **Provider authentication is required**, pointing to provider settings,
  instead of as a generic failed turn.

### Providers and dependencies

- **Claude:** Claude Agent SDK 0.3.291 (Claude Code 2.1.291), whose types are
  unchanged; it fixes dropped permission answers in cloud sessions and lost
  final messages on quit.
- **Antigravity:** agy 1.3.0 changes only the interactive terminal UI, so the
  headless stream Inertia reads is unchanged.
- Codex 0.160.1, Cursor, Kimi Code 2.1.1 and OpenCode 1.18.34 need no change.
- Updated Vite to 7.3.7 for development.

## 0.0.68 — 2026-10-06

Bring your Codex and Claude Code CLI conversations into Inertia, continue a
chat with another model when one hits its limit, and right-click across the
app. Usage limits no longer ask you to refresh, checkpoints take a fraction of
a second on large repositories, the Browser can work on sign-in pages without
revealing what you type, and a follow-up that misses a running turn is queued
instead of lost.

### Browser

- A page with a password or other secret field is no longer withheld from the
  agent. Sensitive fields keep their labels and controls so the agent can sign
  in or fill a code, while what you or the page typed into them is replaced by
  `[redacted]` everywhere the agent reads the page, including copies of the
  value elsewhere in the page. Screenshots and diagnostics are still withheld
  while any such value is on the page.
- The agent can scroll, go back, forward and reload, press Shift+Tab,
  Shift+Enter and Ctrl or Cmd+Enter, and reach controls below the visible part
  of the page. It also sees the page's alerts and confirmations, which Inertia
  answers safely (a confirmation is dismissed unless the action asked to accept
  it), and every page-changing action still needs your approval in Supervised
  mode.
- Clicking or typing in the Browser pane takes over from the agent: its
  current command stops, and it is told you are in control until its next
  action. Leaving a page that asks for confirmation shows Inertia's own Stay or
  Leave box.

### Chats and turns

- A follow-up that does not reach the running agent, because the turn was
  already ending or the agent refused it, is queued for the next turn instead
  of failing. Cursor, Kimi Code and Antigravity, which cannot take a message
  mid-turn, now offer **Stop and send**: Enter stops the agent and sends your
  message as the next turn in the same session.
- Choosing a model from another provider in a project chat with history, or
  **Continue with another model** in the usage-limit row, opens one new chat
  on the same checkout and branch with the whole chat attached as context.
  You can preview or remove that context before the first message, and the
  earlier chat cannot be deleted until then.
- After Inertia quit, crashed or restarted during a turn, the next turn tells
  the agent which request was interrupted and which delegated tasks were lost.
- Right-click menus across the app: **Copy message**, **Copy as Markdown** and
  **Copy code** in the chat; **Open**, **Reveal**, **Copy path** and **Copy
  relative path** on file links, Files and Changes; **Copy**, **Paste**,
  **Select all** and **Clear** in the terminal; spelling suggestions in text
  fields; link and image actions; and **Back**, **Forward** and **Reload** in
  the Browser pane. Shift+F10 or the Menu key opens the menu for a focused
  item. On Windows, Ctrl+V pastes into the terminal.
- A running background task that reports what it is doing now shows the whole
  sentence on its moving line, not just the name of its current tool.

### Usage limits

- Inertia no longer asks you to refresh around a limit. A passed reset shows
  **Reset due**, Codex and Claude quota is checked again a few seconds after
  the reset, and idle quota stays current instead of turning stale between
  checks.
- A scheduled resume keeps checking for new quota for up to an hour after the
  reset. If the provider still reports none, nothing is sent and the row says
  why, with **Resume now**.
- When a provider limits quota checks, Inertia waits as long as it asks,
  keeps the last numbers marked stale for the same login, and says how long it
  is waiting.
- A chat stopped at a usage limit shows **Usage limit reached** above the
  composer even without a reset time, **Limited** with a clock in the sidebar
  and the transcript instead of **Failed**, and its notification says **Usage
  limit reached**. **All provider limits** refreshes itself like the Limits
  page.

### Settings and providers

- **Settings → Agents** frames Providers and Custom backends in one bordered
  panel again, with the list beside the details.
- On Linux, **Update** uses whatever installed the agent's CLI: its own
  installer, npm (also through nvm or fnm), pnpm, bun, Yarn, Volta, uv or
  Homebrew. When Inertia will not run the update, Settings shows the command to
  run instead. Installs too old for Inertia can be updated, Homebrew installs
  are compared with Homebrew's own release, Volta and snap installs are found,
  and OpenCode updates stay on 1.x.
- Signing in with a pasted code works for every provider: after **Copy link**
  or **Open again** the terminal keeps focus, the sign-in terminal has
  **Copy**, **Paste** and **Select all** on right-click, and what you type
  before the login starts is kept. A pasted code is never stored or added to
  diagnostics.

### CLI import

- Import existing Codex and Claude Code conversations from **Settings →
  Projects → CLI conversations**. Browse them as cards, open one to read the
  whole conversation, and import it; an imported conversation is never
  imported twice and the source files stay unchanged. Credentials are redacted
  before anything is shown or stored.
- An imported chat continues the original CLI session. Conversations from
  Codex's archive continue in a new session with the imported messages as
  context, and the chat says which applies. If that session no longer exists,
  the turn fails instead of starting fresh, and a resumed Codex CLI session has
  no Browser or other Inertia tools.
- Conversations of any size can be imported. Long ones keep their opening
  exchange and newest messages, and the chat says how many earlier messages
  were left out.
- `CLAUDE_CONFIG_DIR` from Inertia's environment now applies to every Claude
  process Inertia starts, including sign-in and usage. If it points away from
  `~/.claude`, an existing Claude chat continues in a new session with its
  history.

### Checkpoints

- Checkpoints take about a quarter of a second instead of about five on a
  repository of 24,000 files, because they reuse the repository's index.
- A tracked file that matches an ignore rule, including a case-insensitive
  match on macOS, no longer stops checkpoints, commit review or a commit of
  selected files.
- A turn without a checkpoint says **No checkpoint for this turn** where
  **Revert** would be, with the reason. Checkpoints are written durably, and
  the check for ignored files before a revert is bounded and also works in a
  project folder below the repository root.

### Snapshots

- A snapshot shortcut press is never dropped silently. A press during a
  capture says so; a capture with no open chat is kept for up to ten minutes
  and delivered to the selected chat, an existing draft or a new chat.
  Pending captures are deleted at quit or when Snapshots is turned off.
- On macOS a snapshot contains only the captured window, even when another
  window covers part of it, and a capture helper denied by macOS is reported
  separately from a missing permission.

### Performance

- Running tool output is saved and shown at most once every 64 ms instead of
  once per chunk: 500 Codex output chunks now take 12 database writes instead
  of 501, and the sidebar and conversation list are updated only when a
  command's run actually changes.

### Providers and dependencies

- **Codex:** Inertia is checked against Codex 0.160.1, whose App Server
  protocol is unchanged from 0.160.0.
- **Claude:** Claude Agent SDK 0.3.290 (Claude Code 2.1.290), with no change
  to the messages and options Inertia uses.
- Cursor, Kimi Code, OpenCode and Antigravity need no change for their current
  releases.
- Updated the Claude Agent SDK to 0.3.290 and the MCP SDK to 1.32.1, with
  oxlint 1.87.0 for development. Transitive `proxy-addr` and `source-map-js`
  updates and a newer `global-agent` for the packaging tools clear the
  production and development audits.

### Fixes

- Codex command output is stored once and in order, without a heading per
  chunk or a repeat at completion, and a credential split across chunks is
  still redacted. A stopped turn keeps the output its commands had streamed.
- A turn near its activity budget keeps each command line instead of cutting
  it to a fragment.
- Migration 92 records CLI conversation imports.
- CI only: the checkpoint benchmark's 12,000-file test repository no longer
  overflows Git's output on Windows, where line-ending conversion printed a
  warning per file.

## 0.0.67 — 2026-10-05

A rebuilt Settings page with search, a Diagnostics page you control, a
three-step Report an issue, and a Background tasks panel that shows what each
sub-agent is doing and the tokens it uses. Custom colours now reach the whole
app, and every provider integration is brought up to date with its current
release, with fixes for turns that could fail or end the wrong way.

### Settings

- Settings is one page with nine sections in a fixed order: **Appearance**,
  **Chats**, **Notifications**, **Keyboard**, **Projects**, **Agents**,
  **Devices & integrations**, **Data** and **Help**. Settings that lived in two
  or three places now have one home; new-chat defaults live only in **Chats →
  New chats**, and projects show just their own overrides as "Default (…)".
- Every control saves on its own and says "Saved", or the error, in its own
  row. Typing quickly in the Discord repository URL no longer drops characters,
  and the terminal font slider no longer snaps back.
- Settings behaves as a mode: ⌘, (Ctrl+, on Windows and Linux) opens and closes
  it, the header gear becomes **Close settings**, and Escape leaves it. Text
  you are typing is never thrown away: the first Escape only leaves the field.
  The last section is remembered and focus returns where it was.
- Search inside Settings from the field above the section list, and find any
  setting from the command palette, which now has one entry per setting.
- New settings: quota warnings at 25, 15 or 5 % remaining; desktop
  notifications only while Inertia is in the background; a default access mode
  per project; **Animate mascot**; and the repository display limit.
- When the stored default provider for new chats is not installed, connected or
  runnable, new chats use the first ready provider, and the Model row says so.
- The Discord repository URL must be an HTTPS GitHub or GitLab repository, and
  **Post release to Discord…** asks for confirmation first. **Restore
  defaults** moves to the end of **Data**, says what it resets and keeps, and
  asks inline. Archived chats are listed newest first with a filter and pages
  of 20.

### Diagnostics and Report an issue

- **Settings → Help → Diagnostics** has a switch to turn diagnostics capture off
  and on, **Clear history**, and one **Recent events** list with filters and
  search. Copy support summary, Reveal log folder and process health moved
  here. While capture is off nothing is stored except a minimal record of app
  start and stop, runtime failures, restarts and renderer crashes.
- Runtime error output, main-process failures you can act on and renderer
  crashes are now recorded as coded events instead of being lost. Incidents
  have their own log budget, so they no longer push out lifecycle events.
- **Report an issue** is three steps: describe it, review an editable preview,
  and create it on GitHub, copy it or open GitHub yourself. The AI validation
  step and its model choices are gone, and nothing it wrote is published. A
  sign-in problem shows before you start writing, hand edits are never replaced
  without asking, and a report whose publication is uncertain is never created
  twice.
- Reports carry the Inertia version and channel, OS, Electron version,
  architecture and provider, and with **Attach diagnostics** on, the
  pseudonymised diagnostics of the last 24 hours. The scrubber now keeps
  ordinary error lines and redacts secrets, tokens, credentials in URLs, email
  addresses and absolute paths, including paths with spaces.

### Background tasks

- The Agents panel is now **Background tasks**: one plain list per chat of what
  runs in the background, what each task is doing, its model, tokens and tool
  uses, with Stop where stopping works. Finished tasks fold into one row and the
  list covers the whole chat. Commands you started, Git operations and review
  runs appear in the same list. The shortcut (A) and saved layouts are
  unchanged.
- In the chat, each turn with sub-agents shows one line, such as "2 agents
  working" or "4 agents finished · 1 failed", that opens the panel on that
  turn's tasks. It replaces the expandable delegated-tasks block.
- Codex, Claude and OpenCode report per-task tokens and activity, and OpenCode's
  child sessions now appear as tasks. Cursor reports its tasks when they
  finish.

### Appearance

- A custom colour now drives the whole app at the strength of a preset theme:
  accent, focus ring, links, the selected row, the terminal cursor and the send
  button start from your colour and move only as far as contrast requires.
- A new **Muted colours** switch in **Appearance → Theme** softens every
  colour derived from your hues without changing their lightness.
- The **Resume at reset** / **Snooze until reset** row is a quiet tab on top of
  the composer instead of looking like part of the chat.

### Providers and dependencies

- **Codex:** Inertia is checked against Codex 0.160.0. A command approval with
  several lines, such as a heredoc or a multi-line `python -c`, or a request to
  send input to a running command, no longer fails the whole turn: the approval
  is shown, and input to a running command is titled **Send input to running
  command**. A command too long or unsafe to display is declined on its own and
  the turn continues. Goal turns now use the reasoning effort you chose, and a
  Codex question without options is asked as a free-text question.
- **Claude:** Claude Agent SDK 0.3.289 (Claude Code 2.1.289). A chat refused
  because your organization's settings don't allow its API provider now says
  so. A follow-up you sent while Claude was answering is still answered when the
  first answer ends in an error, or the error says it was not answered. The
  Bash command now appears in its activity, context use after a compaction is
  read from the right entry, and a rejected rate limit marks the turn as
  usage-limited, so it can be resumed or snoozed until the reset.
- **Claude skills:** a selected repository skill can no longer grant itself
  tools, hooks or a model: those fields are ignored and its tool permissions
  always go through Inertia's approvals. A skill that sets `context` or
  `agent` is not offered, and is refused by name if selected.
- **Cursor:** a sign-in, plan, payment or settings message from Cursor ends the
  turn as an error instead of appearing as the answer. "Upgrade your plan"
  counts as a usage limit, and "Please sign in" asks you to connect Cursor.
  In plan mode Cursor's plan is shown to you for approval instead of being
  cancelled.
- **Kimi Code:** **/compact** is no longer offered, because Kimi Code compacts
  in the background without reporting when it finishes, and Inertia used to
  stop that compaction while reporting a failure.
- **Cursor and Kimi Code:** a newer kind of progress update that Inertia does
  not know yet is ignored instead of ending the turn, and an impossible context
  size report is ignored instead of failing it.
- **OpenCode:** plan mode now always denies file edits, whatever the access
  mode; before, Full access and Auto-edit could edit in plan mode. OpenCode 2
  is reported as not supported yet, and a 1.x install is used when both are
  present.
- **Antigravity:** only Antigravity's own auto-denial notice counts as a
  declined approval; other lines mentioning "denied" no longer do.
- Updated the Claude Agent SDK to 0.3.289, Anthropic SDK to 0.131.0, Agent
  Client Protocol SDK to 1.7.0, MCP SDK to 1.32.0, OpenCode SDK to 1.18.34,
  Electron to 44.5.1, electron-updater to 6.8.10, `@napi-rs/canvas` to 1.0.10,
  xa11y to 0.15.2, pdf.js to 6.4.299, Lucide to 1.52.0 and ws to 8.22.0, with
  electron-builder 26.17.0, Vitest 5.0.3 and oxlint 1.86.0 for building and
  testing. Transitive `hono`, `fast-uri` and `ip-address` updates clear the
  production audit.

### Reliability and safety

- The Git, Open and Run menus in the chat header close when you switch chat or
  project before a click can land on a stale menu.
- Cursor notifications that arrive together with the end of a prompt are
  attributed in the order they were sent, and the usage-limit row retries an
  empty first load.
- CI only: the desktop benchmark gates on a warmed median of five launches,
  clipboard-reading end-to-end tests run alone on the shared display, the mascot
  approval test records the main window's state, and a Windows diagnostic test
  is no longer bound by PowerShell startup time.
- Migrations 88 to 91 store the new notification preferences, convert saved
  issue reports to editable previews, add background task details and store
  the muted colours choice.

## 0.0.66 — 2026-10-04

Start a chat without opening a project, let a chat continue when your
subscription quota resets, attach large files that agents read from disk, and
search Help. Text fields get the usual right-click editing menu, and a round of
reliability and safety fixes comes with them.

### New

- Start a chat without a project: choose **No project** in the composer's
  project selector, **Start without a project** in the command palette, or the
  **Start without a project** button on the first-run screen. Each such chat
  works in its own plain folder inside Inertia's data directory, with no Git
  repository. These chats have their own **No project** sidebar section, with
  separate Done and Snoozed lists, shown only when it has chats, and they stay
  out of project lists and filters. Changing the project keeps your draft.
- Deleting or archiving a chat without a project keeps its folder, and with
  confirmations on, the confirmation says where it is kept. If the folder is
  missing or replaced, the chat can still be read and says to start a new chat
  without a project.
- When a chat stops at a subscription limit with a known reset time, the
  composer offers **Resume at reset** and **Snooze until reset**. A resume can
  be cancelled and survives restarts. At the reset, Inertia checks the account,
  the chat and fresh quota, then sends "Continue from where you stopped." once.
  Inertia must be running to resume, and a resume missed by more than an hour
  waits for **Resume now**. Snoozing never sends a message. This works with
  native Codex, Claude, Cursor, Kimi Code and OpenCode Go accounts.
- **Usage → Limits** now shows quota for native Cursor, Kimi Code and OpenCode
  Go accounts. On macOS, a Cursor login kept in the Keychain is read only when
  you open or refresh Limits, so those accounts can snooze until the reset but
  not resume automatically, and the composer says why. Antigravity's CLI reports
  no reset times, and Limits says so.
- Right-click a text field in the main window or a detached chat for **Undo**,
  **Redo**, **Cut**, **Copy**, **Paste**, **Paste and Match Style**, **Delete**
  and **Select All**. Selected text elsewhere offers **Copy**. Opened from the
  keyboard, the menu appears at the field instead of at the mouse pointer.
- Search Help from the **Search help** field, which has focus when Help opens.
  Words match by their beginning, including shortcuts such as "cmd k". Use the
  arrow keys to move through the results, Enter to open an entry's setting or
  topic, and Escape to clear the search. New Help entries cover chats without a
  project, large files and pasted text, provider sessions, the task-end sound,
  attachment previews, Resume at reset, reviewed screenshots and custom colors.

### Chats and attachments

- Attach up to 100 files per message, up to 50 MiB each, with no combined limit
  for ordinary files, instead of 8 files, 10 MiB each and 20 MiB per message.
  Any file type can be attached, including archives; a file without a preview
  shows its file information.
- Agents receive the saved path, name and size of documents and other files and
  read what they need with their own tools, instead of having file contents
  copied into the prompt. Images still use the provider's image input.
- A turn can read its own chat's attachments without an approval prompt in
  Claude, Cursor, Kimi Code and OpenCode. Writes, another chat's attachments and
  everything else still follow the selected access mode. Codex and Antigravity
  are unchanged.
- Pasted text of 32 KiB or more, or text that would exceed the message limit,
  becomes a text attachment. Shift-paste keeps it inline, and if the import
  fails the text returns to the draft.
- Images up to 50 MiB are accepted and resized to 10 MiB each in their displayed
  orientation, with up to 80 MiB of images per message. Claude, Cursor and Kimi
  Code take at most 20 MiB of images per message, and every provider at most 32
  images. A message over its provider's limit is refused before anything is
  sent, and its text and attachments stay in the composer or the queue.
- A queued message over its provider's image limit is refused at once, without
  first reading each of its images.
- `.env`, `.pem` and `.key` files are refused by name, so credentials and
  private keys stay out of attachment storage, which agents can read.
- A large text preview shows the first 1 MiB with a visible notice that the
  complete file is saved. A text file with binary content or another encoding
  is kept without a preview and delivered by path.
- Uploads are sent in pieces and no longer hold up attachments or sends in
  another window. Unsent attachments can use up to 16 GiB, always leaving 512
  MiB of disk free, and a full disk is reported as full storage.
- Sent image thumbnails load only while visible, at most two at a time, the
  focused one first and then in page order. A thumbnail that stalls frees its
  place and is retried. Images are fully decoded before they are accepted, so
  a damaged image is refused, and checking a large attachment for its preview
  no longer pauses the rest of the app.
- Inertia 0.0.65 and earlier understand at most 8 attachments and 20 MiB per
  message, 10 MiB per file and only previewable file types. If you go back to
  one of them, it hides the other attachments of existing messages and deletes
  their stored files at startup. Upgrading again does not restore them.

### Providers

- Approval requests from Codex are tied to the turn or subagent turn that asked.
  A request that arrives after you stop a turn, or **Approve** on a card whose
  turn has ended, is refused to Codex and the card shows as cancelled. Tools
  Inertia runs for Codex are cancelled when Codex's turn ends.
- A tool call the provider has already cancelled can no longer run or ask for
  approval, and cancelling one cleans up its pending approval.
- Cursor receives `CURSOR_AUTH_TOKEN`, `CURSOR_API_ENDPOINT` and
  `AGENT_CLI_CREDENTIAL_STORE` from your environment, and the token is redacted
  from Cursor's output.
- Importing a recovery file from a release that still had Gemini chats moves
  them to Antigravity, as upgrading the database already does.

### Reliability and safety

- Removing, renaming or reconfiguring the hidden project that holds chats
  without a project is refused, its folder cannot be added as a project, and
  every folder operation stays inside the chat's own folder. Duo explains that
  it needs a project.
- Recovery files now use format version 3, which records chats without a
  project. Older Inertia builds cannot read version 3 files; version 1 and 2
  files import as before.
- In **Settings → Model backends**, a save that finishes after you switch
  profiles or cancel no longer discards your edits. Private Connect drafts and
  delivery warnings stay with the chat that sent them.
- Reverting or undoing selected changes keeps a file's UTF-8 byte-order mark,
  and Git review and reversal look up the repository once per operation, so
  they start about a quarter fewer Git processes.
- A terminal tab closed while it was starting no longer keeps retrying.
- On Linux and macOS, Inertia confirms that an agent's processes stopped only
  when it actually saw them stop; a process listing that timed out no longer
  counts as proof. On Linux, Inertia no longer briefly runs more helper
  processes than its limit.
- Add @napi-rs/keyring 2.1.0, packaged on macOS only for the Cursor Keychain
  login, and smol-toml 1.9.0 for Kimi Code's configuration. CI now certifies
  each change on the platforms it affects, in shorter parallel jobs.

## 0.0.65 — 2026-09-30

Find help inside Inertia, hear when a task ends, choose your own light and
dark colors, attach reviewed screenshots on Linux, and use Codex 0.159.0. Each
chat stays with the provider it started on and keeps its provider session
across updates, and the agent Browser now works off screen and on ordinary
pages. A broad round of reliability and safety fixes comes with them.

### New

- Open **Help** at any time from the question-mark button in the sidebar
  footer, or with **Open help** in the command palette. Its topics explain
  each part of the app and can jump straight to the right setting or action.
  The first-run welcome guide is unchanged.
- Hear a sound when a task ends. Turn on **Sound when a task ends** in the new
  **Notifications** card in **Settings → General**, choose one of six built-in
  sounds or import up to eight named clips of your own, and use **Only after
  long tasks** to stay quiet for quick questions. It is off by default, and
  snoozed chats stay silent.
- With more than one project, the sidebar's **New chat** button asks which
  project to use. The current project is selected, so Enter still starts right
  away. The command palette also offers **New chat in…**, and ⌘N / Ctrl+N is
  unchanged.
- Pin the mascot to one of your eight most recent chats with its **Auto /
  Pinned** switch or **Show chat** in its menu. Its bubble now shows the
  project, the elapsed or finished time and plan progress.
- Choose **Custom colors** in **Settings → General → Appearance**: one color
  for the light appearance and another for dark, from the color pickers or by
  typing a hex value. Inertia adapts the shades to keep the workbench
  readable, **System** switches between the two automatically, and detached
  windows and terminals follow. **Reset** returns to the previous preset.
- On Linux, use **Take reviewed screenshot** beside the composer's attachment
  button, even where protected Snapshots cannot run. Pick a window or screen,
  crop it and mask anything sensitive, and approve it before it is attached.

### Chats keep their provider

- A chat that has started stays with its provider. Choosing another provider
  offers a new chat, which keeps the chat's access and interaction mode unless
  you change them. Unused drafts can still switch provider, and model and
  reasoning changes within a provider still work.
- An older chat whose turns ran on more than one provider stays readable, and
  you can still rename or archive it, but it cannot continue. Its controls
  explain why and offer **Start a new chat**.
- A chat keeps its provider session when the provider or Inertia is updated,
  so the provider still remembers the conversation instead of starting over.
  Chats on a custom backend keep the stricter rule and start a new session
  after such an update.
- If the provider can no longer open a chat's saved session, the same turn
  restarts once on a new session instead of failing. The new session receives
  the chat's earlier messages that were already sent to that backend and
  endpoint, with known credential formats redacted, and the message shows a
  **New provider session** note that says why.
- Only the provider's refusal to resume a saved session sets it aside. Usage
  limits, crashes and outages no longer discard a session that still works.

### Providers

- Use Codex 0.159.0, including GPT-6.1 Sol with its reasoning levels and Fast
  mode when Codex offers it for your account.
- When Codex stops a turn after repeated approval denials, Inertia reports it
  as failed with that reason instead of as cancelled, and a subagent stopped
  the same way is shown as failed too. Codex sends this reason only when its
  strict auto-review setting is on.
- Update Codex from Settings when it is installed in its own npm location,
  such as `~/.local` or `~/.npm-global` on Linux. The update status, **Check**
  and **Instructions** stay visible even when the latest-version lookup fails.
- OpenCode no longer loses a permission request or question that arrives as a
  turn starts, and a turn whose OpenCode server has stopped ends promptly
  instead of waiting 30 minutes.
- Claude installed with npm now runs on Windows. Cursor and Kimi Code redact
  credentials even when a streamed reply splits them across chunks.

### Agent Browser

- Each chat's Browser keeps working when it is not on screen. An agent can use
  it from a background chat or a detached window, and its pages stay loaded
  when you switch chats, close the Browser panel, open Settings or reload the
  window. Inertia keeps the Browsers of up to four off-screen chats and closes
  one that has gone unused off screen for thirty minutes.
- Pages with frames, shadow roots or large documents are no longer refused.
  The agent reads the rest of the page and is told which parts were not read.
  A page's content is still withheld once one of its password fields holds a
  value.
- Browser errors say what to do next: a blank tab asks for a page to be opened
  first, rejected arguments name the field, and a failed load names its cause.
  A new wait tool lets the agent wait for text to appear or disappear, or for
  a page to finish loading.
- Providers get complete Browser tool instructions, including the fields each
  action needs, such as the element to click or the tab to switch to. Claude
  now receives these fields instead of empty lists.
- Each Browser action now has its own tool, so Browser tool names change for
  new provider sessions. The old names still work in sessions that registered
  them, so existing Codex threads keep working.
- A Browser request with text that is too long, for example text full of
  emoji, is refused with an error instead of stopping the runtime and every
  running turn with it.

### Reliability and safety

- File references in the composer are refused when they would read a file
  outside the workspace, including through a folder swapped for a link. Disk
  images, `.jar` files and macro-enabled Office files are shown in the file
  manager instead of opened.
- Installing an app update on macOS no longer leaves Inertia unable to quit
  when preparing the update is slow. An interrupted Windows update no longer
  blocks the next launch, and rollback works after the system clock moves
  back. On Linux, the new version gets 30 seconds instead of 15 to confirm it
  has started, so updates no longer time out on slower machines.
- Git treats file names such as `docs/[a].md` literally, so committing,
  comparing or reverting one file no longer touches another. Changes review
  reads removed lines starting with `--` and added lines starting with `++`
  correctly, and handles non-ASCII file names.
- Inertia confirms more carefully that terminals and agent processes have
  stopped on Linux, macOS and Windows, and starting a process in a deleted
  worktree no longer restarts the runtime. Queued messages no longer retry in a
  busy loop while an update is being prepared. When Inertia cannot confirm
  that a provider's helper processes stopped at shutdown, the error now names
  each one and why, instead of only saying cleanup could not be confirmed.
- Recover from a first launch that was interrupted before the database was
  set up. Removing another project no longer switches away from the current
  one, and Linux keeps attachments in your profile instead of the shared
  `/tmp`.
- Settings keeps focus in the Model ID field while you type and supports arrow
  keys in its option groups and menus. Dialogs keep focus after **Refresh** or
  **Delete**, and **Restore defaults** asks first when confirmations are on
  and keeps your imported sounds.
- Closing Help or the welcome guide in the middle of a page change no longer
  leaves a pending update behind, and quick moves back and forth keep the
  outgoing page for its whole transition.
- In the workspace, the review comment you are typing and the loaded diff
  survive a refresh, failed review actions keep your draft and show the error,
  and open terminals keep their shell when a project is renamed.
- Images pasted into a follow-up while a turn runs are no longer dropped, and a
  failed send no longer leaves attachments that the next send loses. The
  response timeline stays steadier while streaming, and a failed copy says
  **Copy failed**.
- A message or image you send to Codex or Claude in the moment before the
  provider reports its turn running is now delivered once the turn starts,
  instead of being refused with "This active agent route cannot accept a
  follow-up."
- Many intermittent test and CI failures were traced to their cause and
  fixed, and lucide-react is updated to 1.48.0.

## 0.0.64 — 2026-09-27

Sign in to every provider from inside Inertia, keep large conversations and
attachments under control, and trust what the app says about each provider.

### Provider sign-in and status

- Sign in to Claude, Codex, Cursor, Kimi Code, OpenCode and Antigravity from
  the in-app **Connect** window. Typing and pasting codes now reach the
  provider, including after returning from the browser, and Ctrl+V pastes on
  Windows and Linux.
- A slow provider check no longer tells you to sign in. It shows **Checking**,
  retries in the background, and then reports a connection problem with a
  **Refresh** action. A definite signed-out answer still shows **Sign in**.
- OpenCode asks for a CLI update only when the CLI is actually incompatible.
  A slow safety check is retried instead.

### Conversations and history

- Open very large conversations in pages instead of losing the connection.
  **Load earlier messages** keeps your reading position, and search results
  and turn links load the right place in main, split and detached chats.
- While offline, **Load earlier messages** explains why it is unavailable,
  and a load interrupted by a disconnect resumes when the connection returns.
- Queued messages survive a restart and are not sent twice after a lost
  acknowledgement. An explicit send retries once after a failed turn.
- When a provider does not confirm a follow-up, Inertia says so and asks you
  to check the chat before resending, instead of reporting it as refused.
- Cursor plans show cancelled steps as cancelled, keep the full list as todos
  update, and never count cancelled work as complete.
- If a provider rejects the first message of a new chat, the composer stays
  on the saved chat so you can retry right away.

### Attachments and storage

- Attach UTF-16 text and colour-coded logs, plus JSONC, JSON5, notebooks,
  MDX, Dockerfiles and other common configuration files. Unsupported files
  get a clear explanation.
- See attachment storage for every chat in **Settings → Archive & data**, with
  a 2–64 GiB budget (16 GiB by default). Nothing is deleted without your
  confirmation, and active chats are always protected.
- The newest attachment previews stay available while scrolling long
  conversations, and new follow-up images appear immediately.

### Reliability

- Stop a Claude turn reliably even when the provider stops responding.
- Antigravity shows failed tools as failed and replaces oversized streamed
  output with the final answer. Claude usage separates session totals from
  each run's own usage.
- Closing a window with Browser tabs open no longer interrupts their cleanup,
  and Inertia quits faster on macOS.
- Changing the system clock no longer leaves a turn stuck, and panels keep
  working when layout preferences cannot be saved.
- Update Electron to 44.4.5, the Claude Agent SDK to 0.3.283, ACP to 1.5.0 and
  the OpenCode SDK to 1.18.32, and refresh the Kimi icon.

## 0.0.63 — 2026-09-25

A clearer workspace, richer chat references and attachments, and more
dependable agent conversations. This release also includes everything from
0.0.62.

### Workspace

- Bring **Run, Open and Git** together in the workspace header, with files
  and changes in the right panel and a unified composer below.
- Open **Terminal** from the surface chooser, with multiple tabs and split
  terminals. Keep the same live sessions when moving between a surface and
  the bottom dock.
- Browse sent images and documents in a dedicated **Attachments** surface,
  separate from Agents, with retained previews and keyboard access.
- Start new chats with the side panel closed and restore each chat’s own panel
  state when returning to it.
- Give projects their own colours and pin favourites. Choose a **Working
  indicator**, including thinking orbs and an Automatic mode. Fixed styles
  stay on the Work tab and working cue; only Automatic replaces tool,
  reasoning and subagent activity icons.

### Chat references

- Type `@this-chat` to hand the agent this chat's own earlier messages when it
  loses track. Reference up to three chats per message, each chat once.
- Referenced chats carry more of the conversation: your opening request and
  every turn's request and answer come first, long messages keep their start
  and end, and small references leave their unused room to larger ones.
- Chat references shrink to fit beside large attachments instead of failing
  the send, and each sent message keeps an exact record of what was shared.
- Reference a chat straight from a new draft, and confirm sharing from another
  workspace inline without leaving the keyboard. Attached chat-context cards
  and previews stay inside the composer, including narrow layouts and
  enlarged text.

### Conversations and attachments

- Keep the **Thinking** strip readable with Claude. It no longer flickers,
  shows whole sentences long enough to read, and holds the current thought
  through short tool calls. The full reasoning stays in its summary.
- Mark **context compaction** in the conversation where it happens, for both
  automatic compaction and `/compact`: it animates like Thinking while it
  runs, then stays as a centered "Compacted context" divider.
- Keep a finished turn finished: the chat no longer flashes back to running
  for a moment after an answer, and an image pasted right then is kept.
- Browse image attachments in a zoomable gallery. Attach plain-text source,
  markup and configuration files, with clearer explanations for rejected or
  unavailable attachments.
- Keep image steering, queued messages and later follow-ups working when
  durable attachment storage is full. Unconfirmed queued sends require an
  explicit retry instead of risking a duplicate after reloading.

### Reliability and privacy

- Preserve Codex turn events that arrive before its start response, and keep
  resumed Claude prompts from being lost behind background notifications.
  Codex and Claude can present up to four questions with four options each.
- Make provider failures more useful, including output limits and custom Claude
  backends. Redact launch credentials from failure details, including encoded
  values and values split by terminal formatting.
- Keep goal controls from stealing typing focus, recover listed chats whose
  details fail to load, and retain saved workflow state when a refresh is busy.
- Restore detached chats to the correct owner after runtime recovery, keep
  split-panel state accurate, and prevent windows reopening during shutdown.

## 0.0.61 — 2026-09-21

A correctness update focused on reliable provider turns, preserving work and
native application icons.

### Provider turns

- Fix Claude staying on **Working** after a final answer when only background
  watchers remain. Rejected or discarded prompts and terminal API errors also
  end the affected turn, including accepted follow-ups. Quiet background
  notices retain the existing deadline for a missing parent continuation;
  active delegated work still requires its completion evidence.
- Preserve Codex's completed or failed result when cancellation arrives during
  cleanup. Malformed provider requests are reported as failures instead of a
  user pressing Stop.
- Correct false connected states after failed login checks, and settle turns
  refused before launch while a provider installation is being maintained.
- Reject mismatched Antigravity and OpenCode conversation identities before
  accepting output or sending a resumed prompt. Confirm Cursor and Kimi apply
  requested model, mode and reasoning settings before sending the prompt.
- Keep approvals, follow-ups and other controls available to admitted runs
  while provider installation evidence refreshes.
- Bound Claude image preparation and stop pending reads when a turn is cancelled.
- Avoid rebuilding the model picker's layout data on every keyboard movement
  through a large catalog.

### Preserve work

- Keep the third and fourth split panes subscribed to their own conversations,
  including after reconnecting with a vacant pane.
- Preserve newer staged changes when a Git reversal fails and rolls back.
- Protect attachment storage and recovery imports when their selected folders
  are moved or replaced during an operation.
- Keep a concurrent credential read from overwriting a newly saved credential.
- Recheck Private Connect access after asynchronous reads, and settle runtime
  recovery safely when its journal cannot be written.

### Native application icons

- Supply Windows with the Inertia icon at its native taskbar and window sizes,
  including detached chat windows, instead of falling back to Electron's icon.
- Register a matching per-user Linux launcher and persistent icon when an
  AppImage is first launched, so Ubuntu can associate its running window with
  Inertia. Preserve desktop entries owned by another integrator.
- Set the AppImage file's icon where the file manager supports GIO metadata,
  preserving an existing custom icon. This takes effect after launch; an
  unopened download's appearance still depends on the file manager.

## 0.0.60 — 2026-09-20

This release contains the reviewed changes since 0.0.57 listed below. Versions
0.0.58 and 0.0.59 were held during release certification and were never
published; both tags remain unchanged. This candidate also fixes Windows
installer module discovery and stabilizes native clock and scroll measurements
without relaxing their safety or performance checks.

### Capture and share context

- Restore experimental Snapshots capture on Linux X11 for Chromium windows
  whose accessibility tree omits the active-window flag. Capture still requires
  one matching foreground window, usable accessibility information and private
  field masking. Configure enablement, shortcuts and permissions in the new
  **Settings → Snapshots** page; the composer camera button is removed.
- Browser evidence checks keep responding while a page is frozen. Capture
  failures explain their cause, and resuming restores the displayed tab.
- Reference a whole chat from the composer. Bounded previews and receipts show
  the context actually shared, cross-workspace sharing requires consent, and a
  failed share preserves the draft. Sending waits for pending context creation.
- Invoke skills with `$` instead of a separate Skills button. Suggestions follow
  the current token, support keyboard selection and stay closed after accepting
  a completion.

### More reliable conversations and providers

- Keep Claude turns open through background acknowledgements, report discarded
  prompts and API errors promptly, and include subagent usage in run totals.
  Claude uses its coding system prompt and preserves plan-mode write approvals.
- When a Claude update invalidates a saved session, supported recovery can carry
  a bounded, redacted excerpt of visible chat history into the replacement
  session. Recovery respects remaining request capacity; it does not restore
  hidden provider state or silently include attachments and tool output.
- Re-verify a provider after its local CLI changes, including when an update
  moves the executable. Concurrent sends share verification, and failed checks
  prevent a turn from starting with stale installation evidence.
- Load Antigravity model choices from the selected local CLI's catalog. A
  connected provider can now populate the model chooser without invented model
  capabilities; failed refreshes retain clearly marked cached information.
- Remember low-quota notices across reloads, while still notifying for a new
  threshold or reset. Apply the maximum-reasoning animation to each provider's
  highest supported reasoning setting and honor reduced motion.

### A calmer workspace

- Return to a chat's remembered reading position, or its latest turn when no
  position is saved. Opening overlays and expanding command details preserve
  the surrounding transcript position.
- Fold adjacent command activity into compact summaries with expandable
  details, while keeping unfinished operations visible. The Thinking strip
  gives readable sentences more time on screen.
- See compact provider Limits, account quota in the composer and account limits
  in Environment Usage. Stale and unavailable quota information stays explicit;
  opening Limits immediately transfers keyboard focus and Escape handling.
- Let color themes extend into the chat, composer and message actions. Newly
  added projects become the active sidebar scope for the next chat.
- Add a theme-colored aurora behind the sidebar brand. Its slow motion pauses
  when the window loses focus and becomes still with reduced motion enabled.
- Customize the desktop mascot with validated sprite sets. Export a template,
  preview imported artwork, then apply or discard it from Settings.

### Performance and upgrades

- Keep Windows Setup's process checks independent of unrelated PowerShell
  modules inherited from the launching shell. The installer still refuses live
  installation processes and unavailable identity checks without terminating
  the app, within the same bounded deadline.
- Keep streamed tokens from re-rendering the app shell and reduce repeated
  runtime snapshots, database reads, frame encoding and diagnostic pruning.
  Timeline navigation and file previews also avoid unnecessary listener changes.
- Upgrade very large legacy profiles through a bounded fallback for migration
  18, preserving the released migration's associations and transactional
  rollback. This resolves the large-profile upgrade limitation listed for
  0.0.56 below.
- Update Claude Agent SDK to 0.3.276, React Virtual to 3.14.13, Lucide to 1.46.0,
  Tailwind Merge to 3.7.0 and Zod to 4.6.5, with refreshed third-party notices.

### Platform notes

- Linux Snapshots requires X11 and working AT-SPI accessibility; Wayland capture
  remains unavailable. Antigravity remains a text-only provider in Inertia.
- Windows and macOS retain manual installation while release signing is
  unavailable. Linux installations still on 0.0.52 need one manual upgrade,
  preserving the existing profile.

## 0.0.59 — unpublished

Held after Windows ARM64 release certification reproduced an installer
process-check timeout caused by the inherited PowerShell module environment.
The corrected installer and reviewed changes are included in 0.0.60 above;
no public packages were published for 0.0.59.

## 0.0.58 — unpublished

Held during native release certification. The reviewed product changes are
included in 0.0.60 above; no public packages were published for 0.0.58.

## 0.0.57 — 2026-09-15

This is the first published release after 0.0.55. It includes all of the workspace,
Antigravity, Git, recovery and dependency changes listed under 0.0.56 below;
0.0.56 was held during release certification and was never published.

- Fix a macOS cleanup race when a recorded descendant exits just before it can
  be stopped. An exact kernel identity check recognizes the exited process
  while surviving descendants still require complete cleanup. This avoids an
  unnecessary recovery lock in that case without weakening process ownership.
- Normalize Windows certification paths and wait for the welcome guide's
  opening animation before measuring its geometry. Native package, shutdown,
  containment and installed-upgrade checks remain required on all six targets.

## 0.0.56 — 2026-09-14

### A clearer workspace

- Drag chats from the sidebar into split view and arrange up to four panes.
  Drop onto a pane edge to split or rearrange it, resize each split with the
  pointer or keyboard, and keep each chat's project, terminal and draft separate.
- Follow live reasoning in a compact Thinking strip that folds into an
  expandable summary when reasoning ends. Delegated agents use compact rows
  with status, elapsed time and accessible actions.
- Scan provider Limits through logos, remaining-quota rings and clear account
  states. Unknown and stale information stays explicit; the display does not
  change provider routing or quota calculations.
- New installations get a short welcome guide with optional demonstrations,
  provider setup and project creation. Existing installations can replay it
  from Settings. The new user guide covers chats, split view, Duo, Git, limits
  and troubleshooting.
- Open chat links to files outside the project with the operating system's
  document handler. Project-local links still open in the workspace preview,
  and failed opens show an inline error that lets you retry. Files open only
  after a click; launchable files and symlinks are revealed in the file manager.

### Antigravity replaces Gemini CLI

- Use a locally installed Antigravity CLI (`agy` 1.2.2 or newer) as the Google
  provider, with streamed text, tool activity and conversation continuation.
  Sign in through the visible provider terminal when prompted.
- Existing Gemini transcripts, turns and review history remain available.
  Their next turn starts a fresh Antigravity conversation; model and reasoning
  choices reset to the provider default. Saved drafts and project defaults
  move to Antigravity too.

### Preserve work and recover safely

- Fix Linux startup and restart loops when restoring saved terminals from an
  environment with blocked guardian control signals. Command admission and
  process cleanup retain their existing checks.
- Changes finds the containing Git repository when a project is a subfolder,
  matching Environment. Refresh and diffs use that repository, while opening
  files, reverting selected lines and requesting agent revisions stay inside
  the selected project folder.
- Restoring a checkpoint first saves a durable recovery checkpoint for later
  edits. If that save cannot be completed safely, restoration stops before
  changing files. Restoration still applies to the whole worktree.
- Database recovery preserves readable but inconsistent profiles and their
  backups instead of treating them as ordinary corruption. Invalid backup
  candidates are rejected without replacing the current database.
- Update validation handles large profiles without requiring a complete
  in-memory copy. Profiles needing migration use a bounded private copy;
  validation does not migrate the live profile.
- Shutdown starts cancellation even when earlier commands do not finish, and
  provider settlement continues to require confirmed cleanup. Failed draft
  writes can be retried after revalidating their original recovery evidence.
- Avoid unnecessary runtime recovery when a detached Linux terminal needs longer
  to finish cleanup than a shorter internal wait allowed. Cleanup must still
  be confirmed within the existing overall deadline.
- Preserve chat renames made while attachments are being prepared. Terminal
  tabs support arrow keys, Home, End and closing with focus on the next tab;
  macOS shortcuts preserve terminal Control chords.
- Optional layout-storage failures no longer prevent startup or split view.
  Model selection has clearer keyboard and accessibility semantics, and
  clipboard actions report their actual result.
- PDF decoding runs in a separate utility process, and unexpected import
  errors use safe, actionable messages. Opening common scripts, executables or
  installers from project files reveals them instead of launching them.
- Worktree operations reject unsupported Git versions before making changes.
  Git 2.36 or newer is required for managed worktrees. Stored turn-text cleanup
  uses the owning conversation's index, and patch compression runs asynchronously.

### Private Connect and verification

- Browser approval is bound to the initiating tab, invitations are consumed
  when pairing starts, and multiple connections share a per-device request
  allowance. Runtime commands also enforce the granted conversation and
  mutation scopes.
- Desktop resume refreshes Private Connect privacy state. Failed authority
  changes must be resolved before replacing an existing gateway.
- Pull-request certification stages actual release packages and updater
  metadata on all six native targets. Focused desktop tests cannot silently
  reduce CI coverage, and Git fixtures are isolated from developer settings.
- Desktop tests release debugger connections and launcher pipes at the correct
  shutdown boundary, while retaining native process-cleanup verification.
- Update Electron to 44.3.0, React to 19.3.0, Claude Agent SDK to 0.3.268 and
  OpenCode SDK to 1.18.30, alongside the reviewed native, packaging and UI
  dependencies. Claude account-verification and cloud-credential failures are
  reported explicitly.

### Known limitations

- Antigravity currently supports text-based turns in Inertia. Image input,
  Snapshots, explicit compaction, reasoning text, Inertia host tools and
  Private Connect prompts are unavailable. Authenticated Antigravity turns
  and its Plan mode's no-edit behavior have not been verified against a live
  account; protocol coverage uses controlled fixtures.
- Very large legacy profiles at schema 17 or earlier can still fail during the
  historical turn backfill. The verified case with 150,000 activities rolls
  back without losing its history; no upgrade workaround is claimed. This
  remains tracked in [#368](https://github.com/eduardtomas1/inertia/issues/368).
- Windows and macOS retain manual installation while release signing is
  unavailable. Linux installations still on 0.0.52 need one manual upgrade,
  preserving the existing profile.

## 0.0.55 — 2026-09-13

### Find and share context

- Search saved messages and final answers from Cmd/Ctrl+K and open the matching
  passage across long histories, split panes and detached chats. New-chat drafts
  survive navigation and restart. Large histories can return labeled partial
  results; reasoning, tool logs and unfinished output stay outside search.
- Enable experimental Snapshots to capture another app's foreground window
  and review its screenshot and accessibility context before sending. Detected
  editable fields are masked, but sensitive content may remain, including in
  overlapping windows. Capture is optional and permission-gated. Linux requires
  X11; Wayland capture is unavailable.
- Disabling Snapshots cancels pending capture and attachment import. A revoked
  capture cannot attach or bring a window forward after re-enabling.
- Same-named attachments with different contents are preserved, attachment
  limits have visible feedback, and PDF charts remain available alongside
  selectable text.
- Successful context compaction leaves a saved timeline receipt, with token
  counts when the provider reports them. Codex compaction tolerates a brief delay
  before its completed turn appears in durable history.
- Up and Down move through wrapped and multiline drafts normally. At the text
  boundaries, repeated presses recall older or newer prompts while preserving
  the unsent draft and edits.
- Scratch prompts saved before this update can be copied from their own
  recovery section. Original saved text and each chat's current draft stay
  intact; keyboard selection waits for that section to load.
- Cancelling a saved-message jump prevents its queued chat switch. Selecting
  the current chat again while another switch is underway restores that choice
  after the pending command finishes.

### Git and the desktop mascot

- See branch tracking and incoming/outgoing commits, search local and remote
  branches, and create tracking branches. Fetch preserves local work; Pull
  requires a clean checkout and fast-forwards only. Existing commits can be
  pushed while unrelated edits remain.
- Branch search and arrow-key navigation stay usable during a background
  refresh. Selections wait for fresh results; changing the query or moving
  focus cancels a waiting selection. Branch-name drafts stay editable and
  focused during refresh, while creation waits for the refreshed list.
- Git actions keep errors and retry controls near the operation. Branches used
  by other worktrees are identified, and ambiguous remote destinations are
  rejected before a fetch can overwrite another remote's tracking refs.
- Fetch respects configured branch exclusions, including patterns that span
  reference namespaces.
- Push keeps the selected branch's commit even when a terminal changes the
  checkout concurrently. Manual branch refresh reports failures visibly.
- Optional automatic pull rechecks the branch and upstream before fast-forwarding;
  a checkout change observed during its inspections cancels the update.
- The mascot has pickup, suspended and landing poses, preserves the grab point,
  and supports repeated dragging and cancellation. Reduced motion remains
  supported; Wayland placement is controlled by the compositor.

### Providers and everyday controls

- Usage now includes Limits, with reported quota windows, reset times, account
  details and freshness. The composer opens the same cached view. Unsupported
  or unverified information stays explicit instead of appearing as zero usage.
- Optional CLIProxyAPI hubs show additional accounts without changing agent
  routing. Equivalent verified accounts can be compared together, while
  accounts with unknown identities stay separate. Management keys remain in
  secure storage. Removing a hub keeps its entry available for retry until
  secure key removal succeeds.
- Supported Codex connections can use an existing reset credit after explicit
  account confirmation. Uncertain results retain the original request for
  retry; ambiguous local credential sources cannot redeem credits.
- Claude turns tolerate large image pastes and supported tool results; raw
  output is bounded before parsing. Rate-limit updates no longer cancel a turn,
  and provider usage can refresh without restarting Inertia.
- Projects can set agent defaults and limits for delegated work. Cross-chat
  context has stricter size and content checks before it reaches a provider.
- Long, incomplete control tags in agent output no longer stall the local
  service while cross-chat context is being prepared.
- Thread context menus expose common actions, and project menus stay open
  through background discovery. Model selection offers runnable providers with
  clearer choices and placement in short windows. Open menus follow the composer
  when loading finishes and the new-chat layout settles. Usage details also
  remain inside short chat panes, with scrolling for the remaining content.
- Choose independent light and dark palettes. Shared theme colors keep controls
  and status indicators readable across the built-in themes.
- The Work tab shows animated agent pixels and elapsed time for running threads.
  Approval, input and result icons animate once on arrival; read idle rows stay
  quieter. Reduced motion and hidden-window animation pauses remain supported.
- Sidebar updates show progress, release notes and restart confirmation. Recent
  attachments open previews, and offline Diagnostics offers actionable failure
  details when the local service is unavailable.
- Diagnostics opens the affected chat, and sidebar and command-palette navigation
  recover when a detached chat window has closed. Native browser previews stay
  behind Snapshot settings and thread hover cards.

### Reliability and maintenance

- Windows avoids unnecessary font fallback work when streaming the first emoji.
- Linux startup retires completed discovery probes correctly. Repeated runtime
  recovery failures stop instead of restarting indefinitely.
- macOS recovery can offer consent after a crash interrupts an ownership-journal
  write, while malformed committed records remain blocked. Windows terminals
  retain the latest requested size while their native session starts.
- Windows workspace actions stop cleanly when child processes reparent or exit
  during shutdown, while preserving unrelated terminals.
- The macOS process helper now targets the app's declared macOS 13 minimum;
  package verification rejects a helper that requires a newer system.
- Each provider's completed model catalog appears independently. Settings
  Refresh can recover an unavailable catalog without restarting the app.
- Quitting during provider detection lets an already-finished authentication
  check settle its process cleanup while keeping cancellation final.
  Completed checks retain their result while confirmed cleanup finishes,
  instead of being incorrectly marked as timed out.
- Successful Claude metadata reads let the SDK finish normally before proving
  process cleanup. This prevents a completed background check from stopping
  the local service; cancellation still remains final.
- Startup recovery preserves unreadable and rejected database backup originals.
  Temporary access, locking or I/O errors stop validation before moving the
  current database; a failed check cannot erase the only recoverable copy.
- Failed Git worktree creation keeps its recovery record when a branch or
  checkout artifact remains, and leaves pre-existing branches untouched.
- Persistence errors while handling a provider result or saving cancellation
  still start exact provider cleanup. A chat remains locked if cleanup or
  terminal persistence cannot be confirmed. Cursor also waits for process
  cleanup when its chat-tool server fails to close.
- Quitting cancels active reviews and context compaction before waiting for
  their commands to finish, while retaining cleanup and storage safeguards.
- Private Connect startup failures report the error and clear the stopped
  gateway, allowing update preparation and a fresh retry.
- Terminal output no longer disconnects a window while a valid conversation
  history backlog is draining. Stalled or oversized connections remain bounded.
- Cancelling a read-only Git inspection on Windows gives it a bounded chance
  to close normally, avoiding a termination race that could block new chats.
  Hung inspections still require confirmed process-tree cleanup.
- Lifecycle certification rejects missing test suites, and cross-platform test
  fixtures publish their ownership receipts atomically.
- Search handles empty saved messages, Snapshot disable failures report when a
  setting may return after restart, and an already-selected Kimi Plan mode works.
- Update Lucide React to 1.41.0, Claude Agent SDK to 0.3.261, OpenCode SDK to
  1.18.29, Anthropic SDK to 0.124.0, and Playwright to 1.63.0.
- Patch the transitive Hono and js-yaml dependencies to 4.13.5 and 4.3.2,
  addressing newly reported security advisories.

Windows and macOS retain manual installation while release signing is
unavailable. Linux installations still on 0.0.52 need one manual upgrade,
preserving the existing profile.

## 0.0.54 — 2026-09-08

### Reliable turns and provider interactions

- Completed turns and conversation state are saved together. Recovery preserves
  committed results, and shutdown retains ownership until process cleanup is
  confirmed.
- Correct Codex steering and exit handling, Cursor questions and approvals, and
  Kimi terminal sign-in. Cold Git discovery on macOS gets a separate bounded
  startup allowance; ordinary repository deadlines stay unchanged.
- Startup diagnostics preserve the first safe failure category when shutdown
  also fails, without exposing raw errors or provider output.

### Saved agents, discovery and reporting

- Starred agents and their keyboard shortcuts restore reasoning, access level,
  Build/Plan mode and supported Fast settings. Unstar and star older favorites
  once to record their full configuration; legacy entries do not grant extra
  access.
- Provider defaults in Settings use an in-page picker that supports Linux,
  pointer and keyboard selection, narrow windows and saved values after restart.
- Automatic Git discovery avoids broad system/home roots, caps traversal and
  status work, and returns useful partial results. Explicit deeper repositories
  remain accessible.
- Settings adds issue-report drafts with limited diagnostic metadata, optional
  Claude assessment, editable previews and explicit publication to GitHub.
  Automatic assessment cannot inspect files or reproduce the issue; other
  provider routes retain the manual reporting path.

Release checks retain native packaging and installed-upgrade coverage; Windows
x64 certification now has the same 75-minute job budget as ARM64. Windows and
macOS continue to use manual installation while release signing is unavailable.
The Linux updater repair first shipped in 0.0.53; installations still on 0.0.52
need one manual installation of this or a later release, preserving their profile.

## 0.0.53 — 2026-09-07

### Linux startup, updates, and turns

- Linux update validation reads the candidate response correctly, and AppImage
  handoffs complete without waiting for the running wrapper to close stdout.
  Workspace discovery avoids probing children outside its remaining budget.
- Fresh provider discovery recognizes updated CLI installations. Explicit
  refusals before a provider launches settle cleanly, allowing a later retry.
  Successful Linux guardian helpers are not mistaken for failures when their
  completion callbacks arrive late.
- Cancelling turns disable active follow-ups while preserving the draft.
  Visible unfocused windows keep incoming content and progress readable;
  hidden windows suspend recurring animation and elapsed work.
- PNG import accepts valid empty IDAT records while retaining checksum,
  decoding, and resource-limit checks. The original reported clipboard sample
  remains unverified.

### Project navigation

- Project filters reopen reliably and can return to All projects. Selecting a
  project in a new chat preserves the draft instead of opening an existing chat.
- The logo opens a fresh chat, and new-chat shortcuts and workspace tools use
  the selected draft project.

Linux v0.0.52 needs one manual installation of this release: its already-running
updater cannot receive the parent-side repair through release metadata. Quit the
old app cleanly, verify the new AppImage against this release's `SHA256SUMS.txt`,
make that exact file executable, and open it with the existing profile. Saved
projects and conversations do not need to be recreated.

## 0.0.52 — 2026-09-06

### Startup, shutdown, and compaction

- Windows can recover the exact malformed startup record left by an older
  failed process launch, preserving saved projects, conversations, and images.
  Shutdown closes new process admission before confirming cleanup.
- Linux AppImage launches briefly wait for a verified owner running a different
  version to release the app, and explain when ownership remains blocked.
  If shutdown cannot finish, a visible notice offers **Retry quit** and
  **Show Inertia** instead of leaving an invisible process behind.
- Codex context compaction works in both Standard and Fast mode, and the same
  conversation can continue afterward. Provider thread and speed validation
  remain enforced.
- Windows installer checks now exercise recovery of two interrupted runtime
  generations, retained history and images, Standard/Fast transitions,
  compaction, and a subsequent turn after upgrading the previous release.
  Unsigned Windows builds continue to explain their manual update delivery.

### A small companion and clearer project navigation

- Enable the optional desktop mascot in Settings to follow real chat activity,
  approvals, questions, errors, and completed work. Drag it into place or move
  it with the keyboard, open the relevant chat, and hide it when needed.
  Its motion respects reduced-motion preferences.
- Project discovery avoids redundant file checks and retains healthy results
  when one repository times out. Short project names remain readable in the
  new-chat composer, including narrow split panes.

## 0.0.51 — 2026-09-06

### Startup and updates

- Windows updates retain the cleanup proof needed to retire the old runtime.
  Setup verifies the existing installation, preserves its profile, and refuses
  to replace files while installed processes remain active.
- If an older Windows update has already left a profile blocked, Inertia
  explains the recovery step: close the app, choose **Restart** in Windows,
  and reopen Inertia. Saved projects and conversations remain in place.
- Linux recovers interrupted update handoffs using the exact prior process and
  package identities. macOS recovery dialogs remain responsive, and cleanup
  handles an owned child exiting during its process census.
- Concurrent shutdown callers now observe the same cleanup result. A pending
  or failed shutdown can no longer appear successful on a second close call.

### Saved work and everyday use

- Attachment maintenance preserves referenced files when a read fails.
  Background reconciliation makes progress with slower helpers while shutdown
  still cancels and confirms their cleanup.
- Background conversations avoid unnecessary elapsed-time updates. New-chat
  drafts and the project picker stay open across unchanged runtime refreshes.
- Windows package checks now verify saved conversations, settings, image bytes,
  and a newly completed turn after an installed upgrade on both architectures.
  Repeated lifecycle checks run correctly on Windows and retain their evidence.

## 0.0.50 — 2026-09-05

Version 0.0.49 was not published; this release includes its changes.

### A simpler workspace with faster project navigation

- Chats, project filters, and project actions now share one compact sidebar.
  Add a local folder or clone a repository, and use the same keyboard-friendly
  search surface from the sidebar or a new chat to choose a project.
- The floating composer and sharper chat panels keep controls close to the
  work. Prompt recall supports editing earlier messages, and menus preserve
  focus and stay inside their split pane.
- Provider-reported context compaction shows an animated “Compacting context…”
  indicator. Its subtle motion respects reduced-motion preferences and pauses
  when the window is in the background.
- Background windows pause decorative motion and recurring UI work, then
  resume when focused. The README and screenshots reflect the new workspace.

### Agent work and application updates retain their owners

- Provider runs, delegated work, and recovered turns retain exact conversation
  and run identities. Interrupted work settles against verified process
  cleanup instead of leaving unrelated chats blocked or spinning.
- Linux reaps adopted children while work is running. Update handoffs retain
  their exact process and package identities, and Windows release checks now
  exercise an installed previous version upgrading to the new package.
- The reviewed dependency graph includes Electron 44.1, updated UI libraries,
  and Node declarations aligned with the supported Node 22 runtime.

### Gemini CLI joins the native provider routes without hiding ACP gaps

- Gemini CLI 0.58.0 or newer now runs through its official `--acp` JSON-RPC
  transport with negotiated models, images, MCP host tools, cancellation, and
  bounded process cleanup. Inertia leaves authentication selection to the
  official interactive CLI and never calls ACP `authenticate`, which can change
  the saved method or clear cached credentials. Google OAuth setup uses the
  CLI's manual-code mode so one validated URL opens once, and ACP—not terminal
  exit status—remains the authentication authority.
- Each turn starts a fresh Gemini ACP session. Because the current CLI can
  return from `session/load` before asynchronous history replay is complete and
  exposes no replay-end marker, Inertia reconstructs only a bounded visible
  user/assistant transcript as application context instead of claiming native
  resume. Hidden reasoning, tool payloads, provider-managed credential state,
  provider session identity, and historical attachment bytes remain outside
  that reconstruction. Text explicitly entered into visible messages remains
  part of the context and should be reviewed like any provider prompt.
- Gemini's outer CLI and inner ACP chat records now have exact per-run ownership,
  with filename-prefix entropy that avoids deterministic concurrent collisions,
  and are removed only after verified process-tree shutdown and workspace-marker
  attestation. Ambiguous or incomplete provider-side cleanup fails the turn
  closed without deleting unrelated Gemini history or account configuration.
- Gemini plan mode and bounded ACP plan updates are projected when available.
  Structured questions and explicit compaction remain unavailable, usage comes
  only from validated prompt-response and ACP usage-update fields, and access
  policy applies one-shot decisions only to permission requests the provider
  reports. Gemini's own policy and allowlists can authorize unreported actions.

## 0.0.48 — 2026-09-04

### Updates and attachment-backed messages settle reliably

- After a Linux AppImage update or remount, startup can retire the exact prior
  runtime generation even when the newly installed guardian has a different
  executable inode. Recovery still proves the prior PID, birth identity,
  process group, session, stopped state, and absence of children before
  termination, and releases the durable claim only after disappearance is
  confirmed.
- Attachment retention, attachment import, and secure-file utility operations
  now correlate terminal results with an operation UUID and wait for the
  parent's exact acknowledgement before exiting. This prevents a valid result
  from being lost to an IPC/exit race and aborting a prompt with
  `message-send/retention/unexpected`.
- Missing, mismatched, duplicate, pre-delivery, or undeliverable
  acknowledgements remain fail-closed inside existing deadlines. Cancellation
  before a cold utility process spawns is retried at spawn, so a late helper
  cannot remain alive and poison subsequent prompts or runtime shutdown.

### Release confidence

- Regression coverage exercises AppImage replacement-helper recovery, durable
  claim clearance, strict one-shot worker correlation and acknowledgement,
  malformed and failed acknowledgement paths, pre-spawn cancellation, and
  repeated PNG-backed prompt sends in a real Electron non-Git workspace.

## 0.0.47 — 2026-09-03

### Messages and local work recover without an app restart

- Sending a normal prompt is now one atomic admission: a failed request rolls
  back its provisional turn and releases the conversation instead of leaving
  every later prompt blocked until Inertia is reopened.
- Startup and replacement retire stale runtime generations through bounded,
  platform-specific ownership proof. Transient Windows journal reads, Linux
  guardian publication, native probes, Git shutdown, and interrupted cleanup
  reconcile without treating uncertain processes as safe or spamming restart
  dialogs.
- Delegated continuations, one-shot provider actions, patch and command
  activities, and recovered turns settle against their exact run and item
  identities. Late events cannot keep a completed activity spinning or attach
  a failure to a newer turn.

### Providers stay current, bounded, and attributable

- Claude coalesced follow-ups retain every exact receipt, including queued
  media, while Codex delegation waits for its owned continuations. OpenCode
  descendant work remains project-isolated and its server identity is poisoned
  whenever shutdown cannot be confirmed.
- Provider discovery, validation, drift probes, output limits, and process-tree
  cleanup now share stricter executable and runtime boundaries. Diagnostic
  output remains available without consuming a provider's output allowance or
  weakening descendant cleanup checks.
- The reviewed provider contracts now target ACP 1.4.0, Claude Agent SDK
  0.3.259, Anthropic SDK 0.123.0, MCP 1.30.0, and OpenCode SDK 1.18.27, with
  secret-free drift checks and deterministic portable coverage for each
  shipped integration.

### Large and split workspaces stay responsive

- Git refreshes, pre-turn artifact capture, renderer projections, and shutdown
  drains are coalesced and bounded, avoiding duplicate process storms and long
  UI stalls while preserving exact repository and conversation ownership.
- Linked files open at the requested target and long previews virtualize their
  content. A new chat opened from the Inertia mark remains scoped to the active
  project, and provider settings use a clearer master-detail layout.
- Composer utilities, Skills, reasoning, response-speed, and scratch-prompt
  menus are positioned inside their active split pane instead of extending
  beneath the screen edge.

### Installed application names stay stable across updates

- Stable production packages keep the installed identity `Inertia` on macOS
  and Windows and `Inertia.AppImage` on Linux. Canary remains separate as
  `Inertia Canary` / `Inertia Canary.AppImage`, while development builds stay
  outside in-app delivery. Public release assets can remain versioned.
- A first in-app update from a manually downloaded versioned AppImage now
  migrates to the durable channel filename, and repeated updates preserve it.
  The Linux handoff validates direct files and realpath containment, copies the
  verified download into the active directory, swaps only within that
  directory, retains an inode-bound rollback link, and recovers interrupted
  transactions from a bounded journal.
- Focused coverage exercises first migration, unversioned and repeated
  updates, spaces and directory aliases, hostile symlinks and occupied paths,
  launch rollback, interrupted recovery, channel isolation, and all three
  platform identities. Native release-container smoke launches Linux through
  its installed filename while macOS and Windows retain their exact bundle and
  executable names.

### Release confidence

- Electron 44 packaging, macOS 13 compatibility, native x64 and ARM64 package
  paths, process containment, migration lineage, provider portability, and the
  exact-tag checksum and provenance boundary remain covered across Linux,
  macOS, and Windows.

## 0.0.46 — 2026-09-01

### Provider work recovers after ownership uncertainty

- When owned-process containment or cleanup becomes unconfirmable, the first registry taint now stops the local runtime once so the supervisor can replace it. Later provider and terminal requests no longer remain permanently fail-closed inside a poisoned runtime.
- Recovery is wired at the shared owned-process registry, so it covers Codex, Claude, Cursor, Kimi Code, and OpenCode as well as provider discovery, validation, metadata, maintenance, and run subprocesses. Non-run provider work receives the same recovery boundary as an active chat.
- Admission remains fail-closed before restart notification. Repeated taint signals are idempotent, stale or deactivated registries cannot restart the current runtime, and a failing notification callback cannot reopen process admission.

### Release confidence

- Integration coverage taints a provider subprocess outside an active run and proves the runtime notification fires exactly once. Provider coverage, both lint layers, type safety, architecture and migration checks, and the complete Linux, macOS, and Windows pull-request matrix remain green at the exact merged fix head.

## 0.0.45 — 2026-08-30

### The Browser is ready when the chat is

- The integrated Browser now starts from the owning chat without a separate warm-up action, works in existing conversations as well as new ones, and keeps the same visible local page available to both the user and the agent. Navigation, tabs, semantic inspection, interaction, and bounded evidence remain tied to the exact project, chat, run, turn, page, and capability authority.
- Provider harnesses can compose reviewed Inertia-owned capability packs without replacing their native transports. Deterministic manifests and frontend audits keep tool availability, instructions, evaluation boundaries, and Browser semantics attributable across Codex, Claude, Cursor, Kimi Code, and OpenCode.
- Editable labels, hidden content, image controls, accessible-name traversal, and opacity boundaries received adversarial coverage so semantic Browser actions remain useful without turning page-controlled content into trusted authority.

### Runtime crashes recover without asking for a reboot

- Windows binds each utility runtime to its exact Electron creation identity before assigning the native Job Object, so a slow PowerShell start cannot target a recycled PID. Admission remains inert until containment is ready and cancels cleanly on stop, process exit, or runtime replacement.
- Linux authenticates guardian completion against the durable owned generation, exact process identity, executable identity, and process group. macOS retries transient privileged census reads within a strict bound while preserving birth identities and fork taint; disappearance, PID reuse, cancellation, parent loss, and exhausted proof still fail closed.
- When macOS must preserve an owned login shell and start an action or provider in a distinct terminal, a delayed response now reconciles that replacement through its exact request identity. The original shell and requested process remain visible, attributable, and retryable instead of leaving a hidden terminal after an IPC timeout.
- Startup now retires only process trees it can prove belong to Inertia and reconciles interrupted runs truthfully. The normal desktop recovery path no longer tells users to restart the operating system. macOS continues to state its real platform limit: an arbitrary descendant that deliberately double-forks into a new session cannot be proven contained by an unprivileged app.

### Daily Work measures active time

- Work durations exclude time while the computer is suspended. Closing a laptop or letting the system sleep no longer inflates the duration of work that was already in progress, while ordinary active time and completed history remain unchanged.

### Native installation and release evidence match the package users receive

- Windows ARM64 installers use architecture-correct application archives and are installed, launched, package-smoked, and uninstalled on a native ARM64 runner. A reboot-success installer code is rejected rather than presented as a recovery strategy.
- macOS Intel and Apple silicon, Windows x64 and ARM64, and Linux x64 and ARM64 containers are checked through their final public package paths. Package-smoke receipts publish atomically.
- Version, migration lineage, architecture, both lint layers, all TypeScript projects, the complete unit and integration suite, portable provider contracts, real Electron recovery, production bundles, renderer budgets, native package smoke, Electron fuses, checksums, provenance, screenshots, and exact-head review remain release-blocking.

## 0.0.44 — 2026-08-25

### CI checks have clearer deterministic owners

- Source-control deadline coverage now advances a fake clock while preserving the production cancellation and cleanup contract. The exhaustive macOS partial-signing matrix runs in one bounded Node process, sidebar motion assertions wait for their exact lazy module to settle, and Agent Browser privacy checks run in a focused Electron scenario instead of extending the unrelated cross-project workspace test. These are test-harness reliability changes: production Git deadlines, signing policy, motion, and Browser privacy boundaries are unchanged.
- Browser evidence coverage now measures hostile-console sanitization against the owning thread's CPU budget and verifies every retained redaction and bounded ledger entry. The compact evidence control also has an explicit accessible name containing its current evidence count, so the audited state remains understandable without its hidden text label.
- The PTY lifecycle benchmark now keeps its fixture alive until all 2,000 ordered records cross the public terminal stream and an explicit acknowledgement returns through the product input path. Stream first-projection evidence retains three raw persistence-path samples, applies the existing catastrophic ceiling to each, and uses their median for the unchanged 75-millisecond shipped-cadence gate. These are benchmark-method changes: production terminal and streaming behavior are unchanged.

### Release confidence

- The detached-chat, composer-command, and Browser-evidence fixtures now assert their owned persisted state, route, accessibility, and teardown boundaries directly.
- Credential-free publication remains an exact 11-file union: four ad-hoc-signed macOS packages, two unsigned Windows installers, two Linux AppImages, two architecture-qualified Linux update manifests, and `SHA256SUMS.txt`. macOS and Windows remain checksum-first manual installs; only Linux AppImages support verified in-app delivery in this configuration.
- Version, release metadata, migration lineage, architecture, lint, type safety, unit and integration behavior, portable provider contracts, production dependencies, renderer budgets, package smoke, Electron fuses, checksums, provenance, and the exact-head release PR remain the publication boundary.

## 0.0.43 — 2026-08-25

### The complete 0.0.42 feature line reaches its first public binary

- Inertia 0.0.43 is the first published binary to contain the complete 0.0.42 feature set described below, together with the completed-answer anchor correction in this section. The `v0.0.42` tag was created, but its platform build never reached publication: there is no GitHub release and there are no downloadable 0.0.42 assets. The 0.0.42 entry remains the historical record of that feature batch; use 0.0.43 for installation.
- A newly completed answer now keeps its exact reading position while ordinary terminal and detail rerenders settle. The bounded anchor survives only for its matching conversation, turn, run, and answer lifecycle, cancels for explicit reader navigation or replacement work, and cannot let a loaded host pull the answer back to the bottom between its first and second stable frame.

### Release confidence

- The positive OpenCode manual-compaction boundary fixture now has enough test-only headroom to observe completion on loaded hosts, while the production 30-minute inactivity deadline and the focused 100-millisecond negative fixtures remain unchanged. Final-answer coverage reproduces terminal and detail rerenders between stable layout frames and verifies the result in a real Electron viewport.
- Version, release metadata, migration lineage, architecture, lint, type safety, unit and integration behavior, portable provider contracts, production dependencies, renderer budgets, package smoke, Electron fuses, checksums, provenance, and the exact-head release PR remain the publication boundary.

## 0.0.42 — 2026-08-25

### Agents can work in a visible, inspectable local Browser

- Each chat can own a hardened, non-persistent multi-page Browser for loopback development sites. Codex, Claude, Cursor, Kimi Code, and OpenCode can inspect a bounded semantic view, navigate, click, type, scroll, and switch pages through host-owned tools while the exact page remains visible in Inertia. Remote sites continue to open outside the embedded Browser, and Browser authority ends with the owning runtime.
- Browser work gains a bounded local evidence timeline for screenshots, console errors, failed requests, navigation, and visible agent actions. Evidence retains exact project, chat, tab, run, turn, document, and occurrence identity; providers receive bounded semantic snapshots and evidence metadata rather than screenshot pixels; and the complete ledger disappears when its Browser closes. A screenshot remains main-process-owned and opens only after exact post-capture approval in a no-preload native inspector that clears on replacement, navigation, eviction, or page closure.
- Evidence fails closed before a provider or renderer can inspect it when a document observes password data or content looks like a credential, private path, credential-bearing URL, malformed encoding, or oversized value. The Browser also revalidates the exact live target through interaction settlement so navigation, focus, nested controls, disabled geometry, and page-script races cannot redirect an acknowledged action.

### Provider and runtime state has one truthful owner

- Running, delegated, retrying, waiting, cancelling, failed, and completed states now come from one authoritative persisted run-state engine. Codex, Claude, Cursor, Kimi Code, and OpenCode settle renderer state with the owned provider process instead of leaving a stale “working” label after failure, interruption, retry, restart, or exit.
- OpenCode descendant sessions form a bounded verified ownership graph. Legitimate subagent work keeps its parent run alive without copying child-private reasoning or tool output into the parent conversation, unrelated sessions cannot extend the deadline, and the root session still decides final completion and cancellation.
- Provider protocol coverage was re-audited and refreshed for ACP 1.4, Claude Agent SDK 0.3.238, and OpenCode SDK 1.18.21. Supervised runtimes now preserve only bounded, reviewed non-secret Git, shell, terminal, WSL, desktop, locale, proxy, pager, Homebrew, Bedrock, and Claude cloud-routing state; credentials, auth selectors, loader controls, executable hooks, malformed endpoints, and arbitrary environment families remain excluded at both process boundaries.

### Files, attachments, and review surfaces stay attributable

- Files navigation is denser and more direct across trees, previews, nested repositories, language-aware links, searches, refreshes, and responsive panel sizes. Exact selected paths, repository ownership, keyboard focus, disclosure, and in-flight search state stay stable instead of being inferred from transient layout or stale reads.
- Picker, paste, and drop attachments now enter a privileged per-document batch lease before the renderer can preview or send them. Pending images do not fetch before acknowledgement, only the exact committed subset becomes provider-visible, and navigation, renderer loss, cancellation, timeout, partial failure, or stale chat/turn authority reclaims every uncommitted intermediate.
- The pre-merge confidence view brings exact-head CI, Codex review freshness, affected areas, focused and portability evidence, bundle deltas, and release readiness into one local surface. Theme contrast, borders, labels, menus, focus, and compact controls were also refined across every built-in palette without flattening the character of light, dark, split, detached, narrow, reduced-motion, or forced-color layouts.

### Recovery and first paint do less work without hiding failure

- Workspace ordering, traversal, streaming first paint, and high-frequency projections avoid redundant work while preserving exact ordering, focus, visible live state, architecture boundaries, and renderer budgets. Performance changes were retained only where measured behavior improved without weakening correctness.
- Recoverable database-family and startup state is quarantined and restored without presenting partial recovery as success. Desktop persistence and hosted evidence now synchronize exact fixture identity, streaming projection, transcript navigation, Files geometry, and Browser bounds without relaxing product deadlines or assertions.
- Updater and restart ownership recover deterministically, off-screen main and detached windows return to a usable display, and partial process, storage, or renderer health remains visibly partial. Node 22.13 is now validated as the minimum supported runtime instead of letting an older Node installation fail later with a less precise error.

### Native releases cover every supported architecture

- Stable release CI now builds and smokes native macOS Intel and Apple silicon, Windows x64 and ARM64, and Linux x64 and ARM64 packages on matching hosts. Exact-tag validation, locked dependencies, native-binary checks, the complete test gate, package smoke, Electron fuses, checksums, provenance, and no-replacement publication cover the full six-architecture union before one writer publishes it.
- Signing remains optional until the project has certificates. macOS uses its verified ad-hoc signature and Windows remains explicitly unsigned, so both platforms use a clear manual download flow; Linux AppImages retain their verified in-app delivery path. Stable feed metadata alone never grants updater authority—the verified packaged capability marker remains decisive—and a partial signing configuration fails closed without making unsigned public packages unusable.
- A separate Canary channel can validate prerelease packages without changing Stable’s latest feed, application identity, local profile, workspace state, updater cache, or protocol. Canary retains and re-verifies its last-known-good package for bounded rollback, while an immutable migration-lineage gate protects every released database migration and its relevant helpers from edits, removal, or reordering.

### Release confidence

- Reviewed dependency updates cover provider protocols, MCP, canvas, virtualization, icons, native SQLite types, and their locked transitive graph. Deterministic portable contracts continue to prove provider success, continuation, tools, images, compaction, failure, cancellation, malformed input, output ceilings, and clean shutdown without downloading unreviewed provider code during the release gate.
- Architecture and both lint layers, all TypeScript projects, the complete unit and integration suite, portable provider contracts, real Electron scenarios, production dependency audit, renderer budgets, migration lineage, native package smoke, Electron fuses, checksums, provenance, and the exact-head release PR protect the release.

## 0.0.41 — 2026-08-21

### Active chats stay compact while follow-ups remain deliberate

- The main and detached composers use the same tighter responsive surface, clearer type, restrained depth, and stable control geometry. Detached windows no longer carry a decorative Live badge, and accepted sends are expressed by truthful Send-to-Stop motion instead of a lingering status label.
- While an agent is running, Enter sends an immediate text follow-up and Tab places it in that chat's durable FIFO queue. Queued drafts survive reloads and detached-window moves, expose exact send-now and remove controls, and are not consumed by failed or cancelled turns.
- Typing `$` opens keyboard-accessible autocomplete for only the enabled skills discovered from the selected Codex or Claude route. Unknown names remain ordinary prompt text, and selection never exposes skill paths or contents to the renderer.
- Long conversations use a richer responsive minimap with a longer bounded rail, more stable nearby turns, and readable previews without mounting distant transcript detail.

### Daily Work, Duo, and project navigation fit their real content

- Daily Work can move between every retained local date with a native date control, reload-safe selection, and truthful unavailable states. Dates from before Daily Work existed remain unavailable rather than being reconstructed from incomplete history.
- Duo setup gains a distinct overlapping-chat mark, stronger contrast, calmer cards, and a compact optional judge section that remains positioned inside the dialog at narrow and wide sizes.
- Project action menus now dismiss on outside interaction like Work menus, while rename focus remains stable through the menu-to-editor transition. Composer, minimap, and dialog layouts continue to adapt across split panes and detached windows.

### Release summaries reach Discord without exposing the webhook

- Settings gains a Discord release-summary surface for a public GitHub or GitLab repository. Inertia compares the latest release with its predecessor and groups a bounded deterministic local diff into improvements, implementations, bugs, and other changes before posting one Discord embed.
- The incoming webhook is stored only in the operating system credential vault. SQLite and the renderer receive configured state rather than the secret, and the privileged main process re-fetches authoritative release metadata immediately before posting instead of trusting renderer-supplied tags, titles, or dates.
- Empty settings remain inert at startup, repository and payload sizes are bounded, public hosting responses are validated, and JSON-safe Discord construction preserves a clean no-secret failure path.

### Release confidence

- Hosted Windows Git and PDF fixtures retain their product deadlines and assertions while receiving enough test-harness startup headroom for copied executables and native canvas loading. Exact-head Linux, macOS, Windows desktop, and both Windows unit shards are green before the release branch starts.
- Architecture and both lint layers, all TypeScript projects, 4,176 unit and integration tests, 430 portable provider contracts, real Electron scenarios, Private Connect, production builds, renderer budgets, native package smoke, Electron fuses, refreshed README screenshots, and the dedicated release PR protect the release.

## 0.0.40 — 2026-08-20

### Chats can move, share context, and coordinate without sharing authority

- Up to eight conversations can move into independent native windows with remembered bounds, taskbar presence, optional always-on-top, and an explicit return to the main workspace. Each chat keeps one interactive composer owner, drafts transfer only when they can be handed off losslessly, and closing a window leaves active agent work running.
- A new cross-chat context chooser shares only the exact visible messages the user selects. Immutable bounded provenance survives reload, different workspaces require acknowledgement, and provider host actions can request context without browsing transcripts or choosing message IDs.
- After one exact approval, Codex, Claude, Cursor, and OpenCode can use host-owned tools to list, inspect, create, dispatch, follow up, observe, stop, and archive independent top-level Inertia chats. Recursion, concurrency, payloads, access, project scope, and lifetime are bounded; credentials, provider sessions, paths, and transcripts remain outside the tool bridge.

### Providers and rich files keep their exact lifecycle

- Native Kimi Code joins the provider catalog with durable migration, managed model and thinking routes, MCP, resume, cancellation, process recovery, typed failures, and the genuine bundled Kimi mark, while existing Kimi-through-Claude profiles remain intact.
- Codex App Server, Claude Agent SDK, Cursor ACP, and OpenCode SDK now share stricter run ownership, cumulative event and byte ceilings, transcript correction, cancellation, cleanup, and redaction behavior. Late or cross-run events remain inert instead of being projected into the wrong conversation.
- Images, PDFs, text, Markdown, JSON, CSV, XLSX, and XLS attachments keep private sent-message previews after reload. PDF and spreadsheet work stays lazy and bounded, scanned PDF pages become provider images only within the shared limits, and unsupported or unsafe documents fail closed.
- Linux runtime recovery journals the exact PID, original parent, process group, process start time, boot, and generation for every owned child. A crashed utility runtime can retire only proven matching descendants before normal work resumes; ambiguous identity remains quarantined.

### Everyday controls are clearer and more truthful

- New and active chats share the same responsive two-tier composer. Literal `$skill-name` tokens are the source of truth, checkout and branch information stays quiet, and Send, Stop, follow-up, and Copy feedback animates only after the corresponding authoritative acceptance or clipboard success.
- Claude OAuth links open through the trusted desktop host without forwarding display state or provider-controlled browser commands. Markdown chat links retain heading targets through Files, and preview failures offer bounded Retry and Source recovery.
- Daily Work uses a simpler day-card mark, announces its dialog state, and keeps reduced-motion-safe activity waves. Release publication can notify Discord with JSON-safe payload construction and a clean no-secret fallback.

### Release confidence

- Version 0.0.40 is prepared and reviewed on a dedicated release PR. Release-candidate PRs run the same complete Windows `npm run check` gate used by an exact tag, in addition to the existing Windows shards and Linux/macOS platform matrix, so the tag is no longer the first full Windows proof.
- The contended Windows generated-PDF cleanup fixture now warms its native canvas dependency before starting the product deadline, preserving the exact second-page cancellation assertion without confusing dependency cold start with product behavior.
- When a fast Linux child exits between spawn and exact ownership claim, Inertia now retires the fail-closed pending record only after proving both its PID and process group are gone. Short provider probes can no longer leave a clean runtime generation permanently blocked from recovery.
- Architecture and both lint layers, all TypeScript projects, more than 4,200 unit and integration tests, 430 portable provider contracts, real Electron scenarios, production builds, audits, renderer budgets, package smoke, Electron fuses, screenshots, and exact-head release gates protect the release.

## 0.0.39 — 2026-08-19

### Provider work stays attributable from start to finish

- Codex child threads are registered from every authoritative SDK start path, buffered child-first events replay in bounded order, terminal events deduplicate, and cancellation interrupts children before their root. JSONL writes, RPC ownership, topology, payload bytes, and provider process cleanup are now enforced at the same boundary.
- Claude correlates every accepted follow-up and delegated task with its exact provider identity while keeping child-owned streams out of parent output. OpenCode replays valid out-of-order parts against the current prompt, and Cursor covers the installed ACP lifecycle and permission shapes without mistaking the editor launcher for the agent executable.
- Delegated-agent cards show readable names, roles, and missions. Their rosters remain folded by default, remember an explicit open choice for the exact conversation and turn, and stay bounded and fail-safe when local preference storage is unavailable.

### Failures and active work explain themselves without adding noise

- Failed provider runs retain a scrubbed one-line summary and an expandable, copyable diagnostic dossier with bounded execution facts, cleanup state, technical causes, and recent provider context. Prompts, answers, credentials, project roots, raw session identifiers, and token values remain excluded.
- The composer separates writing from a keyboard-ordered control rail for context, route settings, usage, and message actions, while narrow layouts keep every action reachable and popovers inside the workspace.
- Live status motion continues when Inertia is visible behind another window, pauses when the document is hidden, and resynchronizes elapsed time and sidebar geometry on return. Daily Work uses a compact native day-ledger mark, and redundant renderer subscriptions and styles were consolidated to restore enforced bundle headroom.

### Release confidence

- Exact-tag publishing now tolerates GitHub's delayed draft-release visibility with bounded retries before asset verification and upload, avoiding a manual rerun without weakening no-replacement safeguards.
- Delegated-agent cancellation fixtures now wait for an explicit protocol acknowledgement before stopping child turns, preserving the real children-before-root contract without racing the Windows full-suite decoder.
- Architecture and both lint layers, all TypeScript projects, more than 3,700 unit and integration tests, portable provider contracts, Electron scenarios, production builds, bundle budgets, package smoke, Electron fuses, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.37 — 2026-08-19

### Files and live conversations handle rich content safely

- Markdown and Markdown-linked project images now render directly in Files with accessible Preview and Source modes, exact heading and cross-file navigation, bounded near-viewport loading, strict image validation, and a safe source fallback for incomplete or oversized documents.
- Image-only and text-plus-image follow-ups can reach an active Codex, Claude, or OpenCode turn without changing its identity or ordering. Private copies, provider acknowledgement, persistence, rollback, and Claude queue reservations remain bounded and attributable across success, failure, cancellation, and restart.
- Claude Read results accept legitimate resized or optimized images while retaining strict MIME, base64, duplicate-payload, event, aggregate-size, and unchanged-PDF validation.
- Cancelling an in-progress database backup no longer lets native validation hold application shutdown open. No partial is published, and a Windows file handle that is still settling remains explicitly unpublished for safe startup cleanup.

### Appearance and active work read more clearly

- A keyboard-accessible theme library adds Inertia, Grove, Ocean, Ember, and Iris palettes across light and dark appearance, terminal colors, first paint, persistence, recovery, and restart. Schema 59 stores the selected palette.
- `/resume`, `/compact`, and the slash-command menu share a stable floating command surface with complete keyboard navigation and clear provider and completion states. Daily Work gains denser totals, truthful provider shares, stable conversation rows, a fixed explanatory footer, and reduced-motion-safe loading.
- Live commentary, tool actions, delegated agents, and Goal tasks now use bounded Beautiful UI motion tied to real states, including truthful warning and failure colors. Concurrent working chats keep their canonical run order instead of jumping as activity updates arrive.

### Release confidence

- Windows unit tests are split into two isolated single-worker shards without reducing coverage, while cross-platform compaction, layout, and release-draft checks are more deterministic. Architecture and lint layers, all TypeScript projects, more than 3,700 unit and integration tests, portable provider contracts, Electron scenarios, production builds, bundle budgets, package smoke, Electron fuses, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.36 — 2026-08-18

### Updates install only when the package can prove they are safe

- Update-capable packages can now check, download, cancel, retry, report progress, and restart into a verified release. Real release AppImages opt in after replaceability checks; Windows and macOS opt in only with complete Authenticode or Developer ID signing and notarization. Development, unsigned Windows, and ad-hoc macOS builds retain the manual browser flow.
- Installation waits for provider runtimes, terminals, database recovery, and durable Private Connect work to release privileged ownership before Electron hands off to the native updater. Ambiguous shutdown, filesystem, signing, or handoff state fails closed instead of risking live work.
- Exact-tag publishing now validates update metadata, package digests, blockmaps, and the complete cross-platform asset union before publication. Draft reuse cannot overwrite or silently replace an asset, `SHA256SUMS.txt` covers the public set, and build provenance attests that same verified union.

### Daily work and conversation navigation stay clear

- A lazy Daily Work dashboard summarizes the selected local day with settled runtime and token totals, provider breakdowns, and navigable conversation cards. Work crossing midnight is clipped to the requested day, older conversations with work today remain visible, and active turns appear without being counted as settled.
- New-chat defaults now show the persisted provider, model, and reasoning choices truthfully across restarts, including explicit provider and model defaults when no override is stored.
- The in-chat prompt index uses a compact Codex-style line rail with progressive neighbor expansion while preserving stable targets, keyboard navigation, virtualization, tooltips, screen-reader labels, reduced motion, and forced-colors behavior.

### Agent activity uses the Beautiful UI motion contract

- Loading, reasoning, streamed answers and citations, approval paging, tool disclosures, task rows, prompt suggestions, context cards, diff filtering, connected plan rows, changed files, and usage insights now carry the matching Beautiful UI durations, easing, blur, transforms, shimmer, stagger, loader sequences, and chart interpolation on real Inertia state.
- The approval surface is a keyboard-native multi-question pager that preserves answers, while counted diff filters and insight charts remain tied to authoritative application data. All 20 referenced primitives are mapped to existing workflows; showcase-only behavior that would require invented runtime data remains deliberately omitted.
- Motion honors the operating system's reduced-motion preference and stays code-split with the response timeline so the renderer entry bundle remains inside its enforced budget.

### Release confidence

- Architecture and both lint layers, all TypeScript projects, more than 3,600 unit and integration tests, portable provider contracts, focused renderer and Electron scenarios, production audits, bundle budgets, package smoke, Electron fuses, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.35 — 2026-08-14

### Standard Codex requests remain standard

- Current Codex App Server versions report the normal processing tier as `default`. Inertia now accepts that canonical Standard attestation, as well as the legacy empty value, for new and resumed conversations and native compaction.
- Fast remains fail closed: a Fast request still requires the exact priority-tier attestation. Claude retains its separate exact on/off verification, while Cursor and OpenCode continue to expose no native response-speed control.

### Release confidence

- Focused Codex and cross-provider contracts, the 335-test portable protocol suite, architecture and lint layers, all TypeScript projects, more than 3,500 unit and integration tests, renderer bundle budgets, Electron scenarios, native package smoke, fuses, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.34 — 2026-08-14

### Live work stays truthful and easy to navigate

- Agent status now follows the newest real provider or runtime event instead of retained text or reasoning. Starting, thinking, searching, coding, commands, tools, responses, approvals, and input waits settle immediately through the transcript, composer, goals, delegated controls, and workspace when a turn completes, fails, or is interrupted.
- The Work index uses compact, accessible conversation rows with restrained motion and bounded virtualization. Large histories preserve keyboard navigation, fully managed action-menu focus and dismissal, rename state, provider identity, split-workspace cues, and collapsed Earlier, Done, and Snoozed preferences without mounting every row.
- Project-file references recognize Java and common source languages, share bounded syntax highlighting across chat, Files, changes, and diffs, and open validated line or range citations at the exact source while preserving literal filenames and project containment. Newline-dense previews render a bounded window around the requested line instead of creating an unbounded renderer DOM.

### Provider controls are native and explicit

- `/compact` now compacts the selected native provider session for Codex, Claude, Cursor, or OpenCode, reports whether an optional focus instruction was forwarded, refreshes usage, and refuses unsupported, stale, interactive, or ambiguously completed operations. OpenCode accepts a genuine lifecycle emitted in the request millisecond while retaining exact session, reason, and message pairing.
- Standard and Fast controls appear only when the selected native provider advertises an authoritative capability. Codex uses its priority service tier and Claude uses SDK Fast mode; the exact choice survives continuation, restart, split chats, prompt stashes, and bound presets without inventing support for other routes.
- Read-only Git refreshes now cancel and settle their sibling status or diff process before returning an error, preserving the triggering failure while preventing Windows repository handles from escaping cleanup.

### Release confidence

- Architecture and both lint layers, all TypeScript projects, more than 3,500 unit and integration tests, 334 portable provider contracts, focused Electron scenarios, renderer bundle budgets, package smoke, Electron fuses, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.33 — 2026-08-13

### Images reach providers in packaged builds

- Pasted and selected images now survive durable retention in production packages even though Electron's `RunAsNode` fuse is disabled. Store operations run through a bounded main-owned utility process instead of attempting to launch the packaged desktop executable as a Node helper.
- Persist, read, and remove operations remain tied to the exact private attachment root and runtime generation. Malformed results, cancellation, crashes, overlapping work, and unconfirmed helper shutdown fail closed; process and payload concurrency stay bounded.
- Native package smoke rereads the exact retained image bytes with production fuses enabled, and the Electron Codex scenario verifies that the provider receives the same SHA-256 bytes the user pasted.

### Release confidence

- Architecture and both lint layers, all TypeScript projects, more than 3,300 unit and integration tests, 288 portable provider contracts, exact-byte Electron delivery, package smoke, Electron fuses, and exact-head Linux, macOS, and Windows gates protect this focused repair.

## 0.0.32 — 2026-08-13

### Attachments stay owned throughout sending

- Image, PDF, and file sends now bind each staged attachment to the exact renderer request before submission. A late utility-runtime claim can no longer lose a race with renderer cleanup and make an otherwise valid send fail.
- Ambiguous transport outcomes remain retryable without weakening ownership. A retry retires the complete intersecting handoff only when neither the current nor a quarantined runtime owns any attachment; omitted files resume their pending cleanup, stale request tokens fail closed, and unlink failures cannot be mistaken for successful release.
- Abandoned handoffs remain bounded, renderer and runtime identities are validated across preload and IPC, and cleanup rechecks ownership after deletion so crossing claims cannot leak or remove a live attachment.

### Release confidence

- The repaired lifecycle is covered across registry, release coordination, preload/runtime protocol, renderer retry behavior, runtime quarantine, attachment resolution, Electron send/preview scenarios, and exact-head Linux, macOS, and Windows gates.

## 0.0.31 — 2026-08-12

### Work, Environment, and Usage stay compact and truthful

- Work is now a clean, search-first task list grouped into Recent, Yesterday, Earlier, Done, and Snoozed. Compact rows keep the genuine bundled Codex, Claude, Cursor, or OpenCode mark beside repository, branch, status, and time without the old filter strip or a second Runs surface.
- The duplicate Activity/Runs popup is gone. Live services, failed checks, acknowledgements, previews, and Stop remain available in the owning workspace's Environment panel, with conversation context preserved when more than one chat can act on similar work.
- Environment opens by default for fresh workspaces and follows the compact Codex-style hierarchy: Changes, worktree, branch, Commit and Push, validated local servers, provider usage, repository, editor, attachments, and delegated work. It avoids a decorative Ready badge while keeping real recovery, offline, and attention states visible.
- A dedicated Usage destination adds 7-, 30-, and 90-day provider, model, and day views for locally measured terminal-turn tokens. Coverage and missing data stay explicit, provider marks remain distinct, and cost is unavailable rather than estimated or fabricated.

### Goals and sent context survive real interruptions

- Codex-native goals continue automatically across provider turns, create a native thread when Set Goal is the first action, and remain resumable after Stop or a hard runtime restart. Continuation timeouts fail visibly instead of leaving an Active goal without a runner, goal mutations serialize with startup, and budget-limited work requires a deliberately raised or removed token target before resuming.
- Images, PDFs, and other sent attachments remain visible with their messages after sending and restart. Private copies use durable reference-counted retention, bounded startup reconciliation, exact capability validation, fail-closed symlink containment, and cleanup that waits for owned child processes before releasing its mutation barrier.
- Claude media delivery now budgets UTF-8 bytes as well as event count, preserving bounded image and PDF inputs without splitting or silently corrupting multibyte provider output.

### Provider and Duo recovery remains fail closed

- Provider ownership is recorded durably before execution and retired only after authoritative cleanup. Raw crashes, unexpected Codex app-server exits, failed process-tree termination, and stale runtime generations keep mutations, attachments, and deletion fenced until recovery can prove ownership is gone.
- Duo restores incomplete launch and deletion state conservatively, preserves exact checkout reservations through retries, and refuses project or conversation deletion while a provider, terminal, attachment, generated file, or revalidated worktree remains owned.
- Runtime cleanup receipts and generation leases use bounded, owner-private, direct-root journals with exact crash replay, no-follow reads, BigInt filesystem identity, and platform-aware process termination. Synthetic downgrade fixtures and Windows lifecycle tests now exercise those same authority boundaries without weakening production migrations.
- Database schema 55 adds durable provider-run ownership, schema 56 sanitizes persisted attachment capabilities, and schemas 57–58 add and validate Usage indexing while invalidating legacy starts that cannot be attributed safely.

### Release confidence

- Architecture and both lint layers, all TypeScript projects, more than 3,300 unit and integration tests, 285 portable provider contracts, focused Electron scenarios, production audits, renderer budgets, desktop performance, package smoke, Electron fuses, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.30 — 2026-08-10

### Git actions stay visual, reviewed, and repository-scoped

- The workspace header now presents one contextual Git action plus a complete keyboard-accessible menu for Commit, Pull, Push or Publish, and Pull request. Branch state, ahead/behind counts, and exact disabled reasons stay visible instead of leaving routine source-control work hidden in terminal commands.
- Changes uses one repository picker and file navigator for both the project root and nested repositories. Review state, commit, push, pull-request recovery, and repository identity follow the selected repository without exposing a stale diff under a newly selected path; root-only revision and summary boundaries remain explicit.
- A commit is built from the exact prospective content the user reviewed, consumes a one-shot receipt, and changes only the selected paths while preserving unrelated staged work. Repository, Git metadata, branch, index, signing policy, or reviewed content changes fail closed before mutation.
- Reviewed commits use Git-native reference locks plus a durable private index journal so an acknowledgement loss, timeout, crash, packed ref, or Windows cleanup race cannot silently create a second commit or erase another Git operation's lock. Recovery completes or preserves only Inertia-owned artifacts before later branch, pull, push, or pull-request work proceeds.

### Completed answers, activity, and delegated work read at a glance

- **Jump to completed answers** positions each newly persisted final answer at the beginning of the transcript viewport by default. It settles delayed and virtualized layout without moving historical conversations or hydrated answers, stops immediately for deliberate reader navigation, and can be disabled in Settings.
- Runs are grouped chronologically into **Recent**, **Yesterday**, and **Earlier**. Each row keeps its provider icon and configured alias beside project, branch, status, and occurrence time, while historical provider attribution comes from the immutable run projection rather than whichever route the chat uses now.
- Delegated work shows provider and harness identity, live elapsed time, provider-reported hierarchy, compact progress, and terminal outcomes in a bounded tree. Separate live or failed branches remain represented, settled history collapses behind an accessible disclosure, **Guide parent** remains an ordinary follow-up, and direct Stop appears only for an exact live Claude Agent SDK task.

### Duo, documents, providers, and worktrees recover conservatively

- Duo keeps launch and deletion locks until cancelled providers actually detach, reconciles ambiguous judge retry or cancellation acknowledgements, and resumes only durable eligible comparisons after restart. Isolated launches pin their source repository identity; owned worktrees carry durable creation and filesystem receipts, ambiguous or still-registered artifacts require manual Git cleanup, and projects cannot be removed around unresolved owned chat worktrees.
- Project and conversation paths are enrolled with persistent filesystem and Git identity receipts. Provider runs, terminals, project actions, and Git commands revalidate those authorities so a same-path replacement or symlink swap fails closed instead of inheriting workspace access.
- Text PDFs retain bounded selectable text, while scanned or sparse pages become private UUID-named JPEG inputs for image-capable routes. Page count, dimensions, memory, files, and aggregate bytes are bounded; mixed PDFs share image capacity fairly; generated pages are removed after completion, cancellation, failure, and restart without exposing their private paths in prompts or persistence.
- Claude skill discovery and selection now use bounded, revalidated private staging and one owned SDK process tree. Claude, Cursor, and OpenCode reject unsafe approval display text, bound provider event state and cleanup, and publish terminal results only after owned processes settle. Attachment preflight rejects over-limit selections before reading renderer bytes, while late, unsent, or cancelled private attachment leases are released instead of drifting into another chat or reload.

### Reusable prompt presets stay deliberately narrow

- The composer can create, search, insert, edit, duplicate, reorder, and delete up to 30 reusable prompt presets. Applying one edits only the selected composer: it does not send automatically, consume the scratch stash, move attachments, or cross into the other side of a split workspace.
- A preset stores bounded text and, only when explicitly enabled, the exact harness, backend, model, and reasoning identity. A route-bound preset explains and refuses a mismatched chat until it is deliberately rebound; endpoints, provider options, capabilities, filesystem context, continuation identity, attachments, chat context, and credentials are outside the preset contract.
- Presets live in the local database with revision-checked mutations and are included in both shell and full reconnect snapshots. Schema recovery validates the table, ordering index, and count-limit trigger before accepting a current database or backup.

### Release confidence

- Provider SDK and supporting dependency updates remain isolated behind their deterministic contracts. Architecture, lint, type, migration and recovery, portable-provider, Electron, performance, production-audit, bundle-budget, packaging, fuse, signature, checksum, provenance, and exact-head Linux, macOS, and Windows gates protect the release.

## 0.0.29 — 2026-08-09

### Runtime boundaries reject ambiguous state

- Every runtime-to-renderer result is validated deeply before it can affect the desktop. Conversation, turn, run, message, activity, reasoning, plan, goal, review, provider, Git, Duo, project-action, and workspace identities now preserve their real storage and ownership relationships instead of relying on shallow array checks.
- Runtime WebSocket delivery uses a 1 MiB soft watermark with progress acknowledgement, a five-second no-progress watchdog, and a 64 MiB absolute queued-byte ceiling. Legitimate multi-megabyte hydration can drain and continue receiving events, while a genuinely stalled consumer remains bounded and disconnects.
- Recovery validates every released v47–v49 column and index before accepting a primary database or backup. Git and provider subprocesses keep only the required non-secret discovery, configuration, network, and identity environment while preserving shell-free, bounded process-tree ownership across macOS, Linux, and Windows.

### Threads stay visible, attributable, and manageable

- Pinning, snoozing, status filters, and a quieter chat index make long project histories easier to scan. Snooze works in the default classic sidebar, keeps active or input-blocked work visible, and expires on time without waiting for an unrelated snapshot.
- Privacy-preserving desktop notifications cover completion, failure, approval, and input transitions. Clicking one recreates or waits for the desktop window, survives renderer hydration, targets either split pane correctly, closes obstructing non-destructive overlays, and keeps working after notification generation is disabled.
- Provider aliases and custom keybindings are consistent across Settings, model selection, the composer, live turn attribution, maintenance notices, Duo, and command search. Rapid edits merge optimistically without stale snapshots or rejected writes erasing newer local input.

### Desktop workflows do more without widening authority

- Inertia can create a GitHub pull request through a bounded, credential-restricted `gh` process, including packaged-app executable discovery and safe Windows batch invocation. GitLab, Bitbucket, and browser fallback stay explicit, and a PR created successfully remains recoverable by URL even if the operating system cannot open the browser.
- The composer exposes the active goal and supported actions directly, shows why skills or tools are unavailable, carries explicit preview context, and stores bounded recurring scratch prompts that never execute automatically.
- Settings adds aggregate process and storage health, safe Chromium-cache clearing, provider identity labels, and keybinding controls. macOS preserves the native traffic-light safe area, while the simplified sidebar and trusted-overlay handling keep navigation clear.

### Private Connect and headless foundations are more resilient

- The packaged Private Connect client is installable as a versioned PWA with a scoped service worker, read-only offline state, UUID-only notification navigation, and HTTP projection fallback while WebSocket reconnects. Authority loss and revocation still fail closed.
- A credential-free, non-listening runtime status CLI reports provider installation/protocol readiness, workspace access, and detected Git, Jujutsu, Mercurial, Subversion, or Fossil roots without exposing executable paths, environment values, authentication, or unsupported mutation claims.

### Release confidence

- Architecture and both lint layers, five TypeScript projects, 2,652 unit and integration tests, 223 portable provider contracts, 46 Electron scenarios, production audits, renderer bundle budgets, and exact-head Linux, macOS, and Windows coverage, performance, packaging, fuse, signature, and smoke gates protect the release.

## 0.0.28 — 2026-08-09

### Goals and native sessions start from the composer

- `/goal` opens the real per-chat goal workflow directly from the composer, while `/resume` lists every eligible native Codex, Claude, Cursor, or OpenCode session that belongs to the current directory. Draft chats resolve through their visible project or worktree instead of requiring an already persisted conversation.
- Native-session terminals preserve exact conversation ownership and retry creation only after a definite not-sent result. Ambiguous delivery never creates a duplicate process, and terminal connection recovery remains bounded rather than silently falling back to a fresh provider session.
- Pending provider questions stay visible beside the active work instead of disappearing into an unreadable activity ledger, and the animated provider-working label now loops without a visible seam.

### Duo finishes the comparison without taking over stale work

- The optional third-model judge is presented in a compact disclosure instead of extending the setup beyond the viewport. Inertia monitors the launched pair in the background, waits for both authoritative terminal states, and opens the completed judge as the primary chat only when the user is still looking at that exact Duo.
- Settings, split changes, project or conversation navigation, chat creation, and source follow-ups cancel or supersede the automatic handoff deterministically. A queued judge can no longer replace newer user work, and an activating send cannot race the pending selection.
- Provider questions raised during either source turn remain actionable, while failed, cancelled, or interrupted comparisons retain explicit recovery controls instead of pretending the judge completed.

### Expensive diffs use bounded parallel work

- Ordinary patches still parse synchronously. Unified diffs above 256 KiB move into a lazy, bounded worker pool so pathological reviews can use more than one renderer core without multiplying workers for normal work.
- Parse-dependent review and reversal actions fail closed while aggregate parsing is pending or failed. Superseded work is aborted, worker failures are bounded, refreshed snapshots retry safely, and the original patch remains available rather than being mistaken for an empty diff.
- The project sidebar returns to a simpler, quieter hierarchy without the heavy folder overlay or duplicated hover label.

### Release confidence

- Architecture and lint checks, four TypeScript projects, 2,360 unit and integration tests, 222 portable provider contracts, 46 Electron scenarios, production audit, 15 resolved exact-review threads, a clean final exact-head review, and green Linux, macOS, and Windows coverage, performance, packaging, fuse, signature, and smoke gates protect the release.

## 0.0.27 — 2026-08-08

### Chats keep their exact workspace and visible state

- Branch, Git, review, project-action, terminal, and file work now resolves through the owning chat and its exact worktree. Draft selection and replacement failures preserve eligible text instead of activating a partial destination, while native-preview shortcuts forward only the exact allowed commands.
- Reconnect hydration keeps the mounted conversation detail, live deltas, drafts, attachments, queued skills, file and Git state, pane ownership, plans, and transcript position until authoritative replacements arrive. An ambiguous mutation timeout no longer recycles an otherwise healthy socket, and Git invalidations remain durable across reconnects.
- Ordinary sends, Private Connect prompts, review questions and revisions, Duo judges, native provider terminals, project actions, source-control operations, sibling chats, and provider cleanup now share canonical checkout authority. Reverse-order races fail closed before a second provider or destructive workspace operation can join the same worktree.

### Duo, goals, and native continuation become first-class

- Duo can optionally lock both source chats and dispatch a separately configured third-model judge after both first turns settle. The judge receives only a bounded brief, attributed visible assistant output, and terminal status—never source sessions, hidden reasoning, tools, attachments, credentials, or permissions—and interrupted judgments require an explicit retry or cancellation.
- Each chat exposes its real Codex-native goal or Inertia-local objective directly from the conversation header, with source, hierarchy, status, and supported actions preserved instead of hiding goal work inside a secondary panel.
- Eligible native Codex, Claude, Cursor, and OpenCode sessions can continue in the owning integrated terminal through server-verified session identity and direct shell-free argv. Inertia refuses stale, custom, missing, active, or unverified identities rather than using a picker, `--last`, a fresh-session fallback, or emulation; Windows batch shims, terminal replacement, process-tree shutdown, split-pane ownership, and the four-terminal cap remain bounded.

### Frequent surfaces open sooner and read more clearly

- Activity, command palette, Settings, and other frequent deferred surfaces preload on bounded idle or intent paths. The Settings chunk remains under its 50 KiB budget, while measured first opens fall from roughly 290–303 ms to low single-digit milliseconds in the representative fixture.
- Settings use calmer neutral surfaces with stronger hierarchy, terminal status and conversation-minimap targets remain readable, and reduced-motion and keyboard behavior keep the same accessibility contract.

### Release confidence

- Architecture and lint checks, four TypeScript projects, 2,330 unit and integration tests, 222 portable provider contracts, 46 Electron scenarios, Windows Codex portability, production audit, exact-head review, and green Linux, macOS, and Windows performance, packaging, fuse, signature, and smoke gates protect the release.

## 0.0.26 — 2026-08-08

### Model routes stay authoritative from chooser to execution

- Lightweight conversation updates now replace the complete authoritative route shell without discarding already loaded detail. Provider, backend, model, reasoning, and continuation identity therefore stay synchronized after refreshes, reconnects, split-pane work, and Duo launches.
- Native provider-default routes remain explicit even when catalogs are empty. Cross-provider and incompatible route changes create the required replacement chat, preserve eligible text drafts, and cannot smuggle stale continuation identity into a new provider session.
- Backend-profile saves compare canonical execution semantics, so a rename or no-op save does not invalidate active routes. Disabled profiles lead to **Open setup**, while genuinely stale saved routes stop advertising Probe or Refresh actions that cannot repair immutable history.
- Markdown code Copy/Wrap state and table export controls keep stable component identity across parent rerenders instead of remounting and losing local interaction state.

### Provider and desktop lifecycles fail closed

- Claude Stop discards accepted follow-ups and closes the per-turn SDK query whenever UUID-less queued input could survive interruption, preventing cancelled full-access work from running later.
- Cursor and OpenCode now launch Windows npm batch shims through the hardened `shell:false` adapter. Cursor also treats every ACP configuration response as authoritative before choosing reasoning and republishes the final option set.
- OpenCode exposes and accepts models only from providers the SDK reports as connected, keeps variant order separate from provider-default reasoning, and no longer treats a successful `0 credentials` listing as runnable.
- A runtime that reports startup failure but stalls during cleanup is force-terminated after a bounded grace period. Runtime and Private Connect shutdown begin concurrently, and Tailscale commands wait for stdio closure so trailing diagnostics are not lost.
- Global shortcuts cannot mutate the workspace behind an open modal. The command palette now traps Tab navigation, takes focus synchronously, and restores the opening control when closed.

### Release confidence

- The provider pass was contrasted read-only with T3Code commit `2c7267ad43a05cf3e30343400c76fd9ac47698e7`, while pinned Claude, OpenCode, and ACP contracts remained authoritative.
- Architecture and lint checks, four TypeScript projects, 2,237 unit and integration tests, 222 portable provider contracts, focused Electron journeys, production audit, independent exact-head review, and green Linux, macOS, and Windows E2E, performance, packaging, fuse, signature, and smoke gates protect the release.

## 0.0.25 — 2026-08-05

### Private Connect replaces the hosted companion stack

- The retired relay-based Remote Companion is replaced by a packaged, Tailscale-only Private Connect PWA. Inertia binds an ephemeral loopback gateway and exposes only that gateway through an ownership-checked private HTTPS Serve mapping—never Funnel, public HTTP, a hosted relay, or an inbound LAN listener.
- Five-minute fragment-only invitations, matching comparison codes, explicit desktop approval, encrypted device grants, secure host cookies, CSRF checks, and single-use WebSocket tickets protect pairing and reconnects. Locking the desktop closes live access immediately while preserving a non-expired grant for a safe reconnect after unlock.
- Monitor devices receive bounded sanitized conversation projections. Collaborate devices may additionally submit idempotent supervised prompts, answer non-secret input, and stop the exact active run; files, terminals, Git, approvals, secrets, provider settings, Full Access, and arbitrary command execution remain desktop-only.
- Connections & devices now surfaces pending approvals outside Settings, reports genuinely live browser sessions, and lets the user edit a paired device's access level, project scope, expiry, or revoke it. The packaged PWA includes responsive light and dark presentation, bounded concurrent requests, stable reconnect behavior, and safe same-delivery prompt retries after an uncertain acknowledgement.
- Legacy Remote Companion configuration and artifacts are removed deliberately. Existing companion pairings are not migrated and must be approved again through Private Connect.

### Provider routes and remote questions stay usable

- The model chooser keeps a native **Provider default** route available when Codex, Claude, Cursor, or OpenCode returns an empty model catalog, even when custom backend profiles also exist. Cross-provider choices persist the complete provider and model identity, while signed-out routes lead to **Connect** instead of failing after submission.
- Private Connect preserves provider-supplied question identities, including non-UUID identifiers, and supports bounded free-form answers alongside structured choices without exposing secret-input prompts to the browser.
- Pairing collection windows, WebSocket liveness, constant-time CSRF validation, scoped connection policies, Windows-safe Tailscale discovery, and cleanup diagnostics close the remaining cross-platform lifecycle edges.
- Architecture and lint checks, four TypeScript projects, 2,199 unit and integration tests, 218 portable provider contracts, Electron scenarios, production audit, packaged Private Connect asset verification, fuse checks, and native package smoke are green on Linux, macOS, and Windows.

## 0.0.24 — 2026-08-04

### Recovery waits for a genuinely quiet moment

- Initial, first-settled-turn, hourly, and validation-retry backups now share one scheduler that deduplicates pending work and waits until turns, critical settlement, recovery operations, and other backups are quiet.
- Every completed, failed, or cancelled turn renews the complete interaction grace period. Validation failures use a separate bounded exponential backoff, so an ordinary eligibility retry cannot accidentally shorten either deadline.
- Explicit manual backups still start immediately after joining any in-flight operation, successful manual work satisfies racing automatic requests, and shutdown cancels pending timers and unfinished backup work without starting new database-sized work.
- Recovery coverage now exercises blocked triggers, trigger races, rotation, finite retry exhaustion, shutdown cancellation, consecutive settlement, and the precedence between interaction grace and validation backoff.

### Long transcripts stay measurable without stealing focus

- Follow-latest converges through bounded virtual-row and Git-artifact layout corrections, reaches the real settled bottom, and yields immediately when wheel, touch, pointer, or keyboard input shows that the reader moved into history.
- A late content or resize callback can no longer reclaim the viewport after intentional navigation on slower Windows runners. **Jump to latest**, a newly accepted turn, and a conversation change remain explicit ways to resume following.
- The desktop benchmark now uses an authoritative 300-turn conversation plus a separate recovered-history stress case, measures the complete provider-to-paint path over repeated samples, and retains raw stage attribution without counting hidden paints produced by the old auto-follow race.
- Hosted performance gates preserve reader navigation, final-answer visibility, real bottom reachability, mounted-row bounds, streaming latency and cadence, long-task and frame evidence, WAL growth, workspace release, repeated cycles, and long-session soak behavior across all three operating systems.

### Provider startup and runtime recovery are less surprising

- `CODEX_HOME=~/…` is expanded before shell-free Codex discovery and launch on macOS, Linux, and Windows, while other-user and variable syntax remains literal instead of being interpreted by a shell.
- A runtime-ready signal that arrives during a failed renderer connection attempt now invalidates that attempt and reconnects immediately rather than waiting for exponential backoff.
- Turn Git-artifact finalization and the desktop benchmark share the same explicit timeout contract, keeping product behavior and release evidence aligned.
- Architecture and lint checks, four TypeScript projects, 2,424 unit and integration tests, 53 Electron scenarios, repeated transcript anchoring, portable provider contracts, production audit, desktop benchmarks, native packaging, fuse verification, and package smoke are green on Linux, macOS, and Windows.

## 0.0.23 — 2026-08-03

### Supervision and recovery stay truthful

- Legacy Codex patch approvals once again use the provider's supervised flow, reject unsafe display text, and show every bounded source and move destination before the user decides.
- Duo dispatch and recovery are durable across partial launches, restarts, deletion attempts, and explicit acknowledgement. Obsolete recovery alerts clear only after an authoritative clean recheck.
- Remote Companion now distinguishes an absent browser identity from an expired sealed or legacy grant during cold start. Expired grants are removed, never open transport, and lead directly to truthful re-pairing guidance.
- Recovery status no longer describes an unvalidated retained SQLite backup as verified, and the UI distinguishes portable export from full database recovery.

### Frequent paths respond sooner

- Sustained transcript streaming now uses a measured 64 ms cadence while preserving the fast first flush, Unicode boundaries, persistence ordering, terminal delivery, and restart reconstruction.
- Frequent lazy surfaces prefetch on idle or intent, show immediate loading shells, avoid high-frequency backdrop blur, and use shorter interaction motion without weakening reduced-motion behavior.
- Expensive recovered history stays collapsed and unmounted until requested. Its cost includes inferred turns, messages, reasoning, plans, checkpoints, and activity detail, and a same-conversation history that becomes expensive collapses before mounting the new weight.
- Model-route refresh and asynchronous menu updates preserve navigation and restore focus only when the user has not deliberately moved it elsewhere.
- Production-path platform and desktop benchmarks cover streaming paint and gaps, long tasks, SQLite WAL growth, long-thread scrolling, first-open latency, split panes, terminal activity, scaling, memory, and repeated-open soak behavior without relaxing the established hosted ceilings.

### Provider, remote-release, and supply-chain confidence

- Remote Companion browser and relay artifacts carry checked component versions and release-time compatibility validation while the conditional-projection floor remains pinned to protocol version 0.3.0.
- OpenCode SDK 1.18.10 ships as an independently revertible protocol update, protected by all 217 portable provider contracts.
- Newly disclosed transitive issues are resolved with `fast-uri` 3.1.5, `ip-address` 10.4.0, and `hono` 4.12.34; the production dependency audit is clean.
- Architecture and lint checks, four TypeScript projects, 2,398 local unit and integration tests, focused real Electron expiry coverage, exact-head review, and green Linux, macOS, and Windows E2E, benchmark, packaging, fuse, audit, and smoke gates protect the release.

## 0.0.22 — 2026-08-02

### Long sessions stay lighter across every platform

- Historical transcript rows now remain stable through unrelated workspace updates, conversation drafts persist on a bounded cadence, and Activity Center clocks update without rebuilding the surrounding run list.
- Large model catalogs virtualize while preserving search, favorites, focus, and keyboard navigation. A 750-route regression keeps only a small visible window mounted instead of paying for the complete catalog.
- Workspace file metadata shares bounded containment work, and terminal output coalesces for at most 8 ms into bounded frames. The measured 10,000-callback fixture falls from 10,000 WebSocket frames to one without losing ordering or final output.
- Reproducible core, desktop, and packaged-app performance reports now run across Windows, Linux, and macOS so platform-specific regressions have evidence instead of guesses.

### Local data has a real recovery path

- SQLite startup distinguishes a clean first launch, a valid database, an unsupported future schema, and corruption. Validated rotating backups can restore the newest safe state while preserving the corrupt primary for investigation.
- Settings exposes explicit native-dialog export and import recovery flows. Imports are serialized, idempotent, project roots are reauthorized, and recovered access returns to supervised mode.
- Streamed messages and reasoning append through bounded chunks instead of repeatedly rewriting the complete growing value, then compact atomically when the turn settles. The measured WAL volume falls from 69.62 MiB to 7.19 MiB in the representative stream fixture.
- PDF and document extraction uses bounded initialization, concurrency, memory, deadlines, cancellation, and sibling cleanup. The packaged smoke path validates extraction only after the runtime is ready.

### Remote Companion becomes deployable and cheaper to keep open

- A guided local-development or self-hosted setup validates HTTPS/WSS, TLS, origin policy, headers, component compatibility, endpoint ownership, and persistence before Remote Companion can be enabled.
- Pairing uses a fragment-only companion link and QR code with a visible countdown, exact grant summary, regeneration, cancellation, and recovery actions. No invitation secret is placed in a server-visible query string.
- Relay endpoint authentication v2 adds durable host-key binding, signed challenges, epochs, bounded first claims, authenticated takeover, replay resistance, and crash-safe reset/re-pair behavior while keeping application payloads end-to-end encrypted.
- Versioned, checksummed browser and relay artifacts ship with a pinned private-network deployment recipe. The desktop still opens only an outbound connection and Inertia still operates no hosted relay.
- Browser lifecycle supervision uses one generation-owned connection attempt with bounded backoff, wakeups, terminal failure classification, stale-cache labeling, and no replay of ambiguous prompt mutations.
- Repeated unchanged state and conversation reads now use strong grant-bound validators and encrypted `not-modified` responses. A bounded large-history fixture reduces the unchanged relay envelope to under 1 KiB and saves more than 90 KiB without hiding acknowledgements or authority changes.

### Release confidence

- Architecture and lint checks, four TypeScript projects, 2,359 local unit and integration tests, 213 portable provider contracts, focused Remote Electron lifecycle coverage, production audit, exact-head review, and green Linux, macOS, and Windows E2E and packaging gates protect the release.

## 0.0.21 — 2026-08-01

### Delegated work is readable and truthful

- Subagents now show their real harness and backend route, parent relationship, elapsed time, concise activity, provider state, and terminal outcome in both the transcript and Goal panel.
- Completed, failed, cancelled, and lost delegates retain the provider's authoritative result instead of collapsing into a generic failure or a contradictory local state.
- **View turn** moves to the owning transcript turn, while **Guide parent** prepares an ordinary composer draft rather than pretending Inertia can message a child agent directly.
- Direct Stop remains available only for live Claude Agent SDK tasks whose harness can own and acknowledge the operation.

### Follow-ups and cancellation survive races

- Follow-up messages are persisted only after provider acknowledgement, preserve their original submission order, and cannot rewind conversation or project freshness while waiting.
- A delayed acknowledgement no longer clears an explicit user settlement action made while the provider was responding.
- Claude cancellation notifications may win a stop-transport race without being overwritten by a local fallback; later authoritative terminal detail can still enrich the same trace without changing its established outcome.

### Release confidence

- Architecture and lint checks, four TypeScript projects, 2,006 unit and integration tests, 202 portable provider contracts, targeted Electron coverage, production audit, five exact-head review rounds, and green Linux, macOS, and Windows CI protect the release.

## 0.0.20 — 2026-08-01

### Remote Companion fails closed at every authority edge

- Disable, revoke, permission reduction, replacement pairing, screen lock, disconnect, and shutdown serialize through durable authority-reduction markers. New sessions and late mutations remain blocked until the exact reduced state is safely persisted.
- Pairing replacement revalidates the same live request after the durable marker and before changing a key or grant, so an expired or disconnected route cannot become authorized after the fact.
- Remote prompts recheck the exact device, session, route, project, conversation, supervised access mode, and runtime state immediately before posting. The self-hosting docs now state plainly that Inertia neither bundles nor operates a public relay or companion site, and that transcript sanitization is not semantic data-loss prevention.

### Runtime reads recover without replaying writes

- Retry-safe reads keep the local socket alive through bounded slow operations, while ambiguous mutations reconnect and hydrate authoritative state before the user can retry.
- Workspace Git discovery, diffing, turn comparison, secure-root checks, and renderer authority issuance share aggregate deadlines. Stale generations cannot replace newer scans, and work that finishes after a deadline cannot create late authorities or update the UI.
- Supervised/access-mode and provider-route changes are acknowledged before a prompt is sent. Cursor's auto-edit mode now preserves its real approval semantics instead of being flattened into another access label.
- Packaged shutdown destroys the renderer only after owned runtime cleanup, while Remote Companion rejects authority mutations admitted after shutdown starts and still drains reductions already in flight.

### Long workspaces stay clearer and lighter

- Conversation minimap markers grow into a readable request preview on hover or keyboard focus without duplicate tooltips or unstable scroll anchoring.
- The active model name uses a stronger animated colour wave with explicit reduced-motion and forced-colour fallbacks.
- Files, Git state, workspace mentions, provider controls, and split panes initialize lazily and keep their state attached to the exact conversation that requested it.

### Release confidence

- Architecture and lint checks, four TypeScript projects, 2,002 unit and integration tests, 202 portable provider contracts, 42 Electron scenarios, production audit, exact-head review, and green Linux, macOS, and Windows packaging, fuse, and smoke gates protect the release.

## 0.0.19 — 2026-07-31

### Remote authority is narrower and easier to revoke

- Remote Companion grants can now be limited to explicit conversations as well as projects. Selected projects and conversations are revalidated against the current workspace before access is admitted.
- Prompt-capable grants expire within seven days, stale and archived scopes are removed, and active grants refresh on a bounded cadence without turning ordinary status reads into durable writes.
- Legacy project-wide grants remain operable through an explicit migration path and can be narrowed from Settings instead of silently gaining broader authority.
- Prompt delivery rechecks the exact device, session, route, project, conversation, access mode, and runtime state immediately before posting.

### Browser identity and protocol state fail closed

- The companion browser stores a non-extractable ECDH P-256 private key, validates the corresponding public key, and rejects malformed or mismatched persisted key pairs rather than trusting a broken identity.
- Protocol version 2 keeps the desktop, browser, and relay on one explicit contract. Incompatible peers fail clearly instead of being interpreted through an older message shape.
- Corrupt remote-vault state fails closed through documented recovery paths. The reference relay's unauthenticated endpoint-registration limitation and the deferred host-key design are explicit; application payloads remain end-to-end encrypted and replay-protected.
- Remote transcript projections are sanitized, byte-bounded, and cached within a fixed memory budget so a long conversation cannot turn remote viewing into unbounded runtime retention.

### Privileged lifecycle edges stay bounded

- Privileged IPC rejects unknown payload fields, preventing accidental authority expansion through partially understood commands.
- Project identity refreshes use bounded concurrency and preserve their cap through timeouts and disposal, including large or adversarial workspace sets.
- Screen lock, suspend, runtime shutdown, relay disconnect, and remote-session teardown now revoke or settle owned work without waiting forever on an unresponsive peer.
- New threat-model and renderer-isolation documents make implemented guarantees inspectable, while the database-recovery, relay-authentication, and security-boundary coverage documents explicitly record deferred gaps.

### Release confidence

- Architecture and lint checks, four TypeScript projects, 1,944 unit and integration tests, 198 portable provider contracts, 42 Electron scenarios, production audit, adversarial remote-authority and browser-key fixtures, three-OS packaging, package smoke, Electron fuse verification, checksums, and provenance protect the release.

## 0.0.18 — 2026-07-31

### Remote Companion, intentionally narrow

- Remote Companion adds an experimental, opt-in browser view for safe live conversation projections and separately authorized text prompts to existing supervised conversations while the desktop remains online and authoritative.
- The desktop opens only an outbound WebSocket. A dependency-minimal browser and self-hostable in-memory reference relay are included, but Inertia does not operate a hosted relay or expose an inbound desktop listener.
- Pairing uses an explicit comparison, device-specific project and scope grants, expiry, revocation, screen-lock suspension, and local audit history. Application payloads are end-to-end encrypted, replay-protected, byte-bounded, rate-limited, and stored with a separate encrypted platform-vault identity.
- Remote projections are restricted to sanitized user and assistant text. Approvals, secrets, files, attachments, terminals, Git mutation, provider settings, diagnostics, new chats, Full Access, and generic commands remain unavailable remotely.
- Prompt delivery revalidates the exact live session, route, grant, project, conversation, supervised access mode, and runtime preparation immediately before its one-time commit, preserving known non-delivery versus posted-but-unconfirmed outcomes.

### Delegated work stays truthful

- Codex and Claude subagents retain provider-reported hierarchy, status, continuation, and terminal outcomes across reconnects and persistence instead of collapsing every completed child into a generic failure.
- Live and completed delegated work exposes only actions supported by the selected harness. Guidance remains an ordinary parent follow-up, while direct child cancellation appears only when the provider can own and acknowledge it.
- Goal and activity views keep child state compact but informative, including waiting, blocked, completed, failed, cancelled, and lost outcomes without inventing lifecycle certainty.

### Stronger feedback and shutdown edges

- Long-conversation minimap markers preview the corresponding user request on hover and keyboard focus, grow predictably, and avoid duplicate browser and custom tooltip labels.
- Attachment imports, terminal process trees, provider children, and the supervised utility runtime now use bounded shutdown and explicit process-tree confirmation across Windows, macOS, and Linux.
- Clipboard copy, reasoning summaries, prompt drafts, long-thread refresh behavior, remote grant expiry, archived-conversation authority, and relay send boundaries remain owned by their exact current session.
- The Windows remote-vault regression test now drains its asynchronous pairing audit before checking durable state, matching the real service lifecycle and removing a platform-specific file-replacement race without changing runtime behavior.

### Release confidence

- Architecture and lint checks, four TypeScript projects, unit and integration coverage, portable provider contracts, remote-browser Electron E2E, production audit, encrypted-vault and protocol adversarial fixtures, three-OS packaging, package smoke, Electron fuse verification, checksums, and provenance protect the release.

## 0.0.17 — 2026-07-30

### Graphite Ink gives the workspace a calmer edge

- Dark mode now uses a near-black graphite canvas with clearer elevation, selection, focus, and muted-text contrast instead of a blue-leaning surface stack.
- Active agents communicate progress through a restrained animated identity-text wave rather than a detached status circle or broad loading wash.
- Code, diffs, inline code, and syntax tokens use a compact semantic palette that stays legible without turning the transcript into a rainbow.
- Light mode, forced colours, interface scaling, response density, and reduced-motion behavior retain explicit readable fallbacks.

### PDFs become real prompt context

- Images, PDFs, and supported documents can be pasted or attached, previewed at a useful size, removed, and sent without the composer becoming falsely blocked.
- Linux clipboard PDFs with missing MIME metadata are identified from their verified file content instead of being rejected before the prompt can run.
- Providers receive bounded text extracted from the exact privileged attachment claim; image paths remain image-only, and unsupported documents stay honestly identified rather than being relabeled.
- PDF extraction is limited by pages, time, dimensions, pixels, per-document text, and aggregate prompt context so an oversized or malformed document cannot monopolize the local runtime.

### Delivery and persistence stay authoritative

- Document preparation shares the bounded send deadline with route readiness, skills, Git context, and checkpoints. A timed-out or cancelled request releases its privileged attachment claims instead of leaking work in the background.
- Renderer and runtime deadlines leave enough room for ordinary PDF extraction while still failing with a specific, recoverable explanation.
- An append-only schema migration persists attachment execution-context references alongside existing file, diff, terminal, and review-note context, including upgrades from the released v0.0.16 database.
- Package smoke now exercises the shipped PDF worker and native canvas path, including known-text extraction, so Linux, macOS, and Windows artifacts validate the feature they distribute.

### Release confidence

- Architecture checks, lint, four TypeScript projects, 1,596 unit and integration tests, portable provider contracts, focused PDF Electron E2E, production dependency audit, exact-head Codex review, and green Linux, macOS, and Windows packaging gates protect the release.

## 0.0.16 — 2026-07-30

### A smaller application before the first conversation opens

- Initial renderer JavaScript falls from approximately 3.16 MiB to 609.2 KiB, while entry CSS falls from approximately 377 KiB to 276.1 KiB.
- Transcript, workspace tools, Activity Center, command palette, settings, dialogs, and terminal assets now load as focused deferred chunks instead of competing with the first secure window paint.
- Bundle budgets cap entry JavaScript, entry CSS, the deferred transcript chunk, and total renderer JavaScript so future features cannot silently undo the reduction.
- The secure window begins loading concurrently with private attachment reconciliation, and a narrow privileged readiness signal reconnects the renderer as soon as the supervised runtime is available.

### Long histories pay for what is visible

- Transcript virtualization now responds to message length, tool-detail size, activity volume, and compatibility-history weight, beginning at 14 ordinary rows or 10 already-heavy rows.
- Closed historical execution details leave the DOM, hot timeline and sidebar projections reuse stable inputs, and scroll-anchor restoration uses a cached target with a bounded 600 ms stabilization window.
- Streaming answers skip expensive syntax highlighting until settled. Oversized or unusually tall code remains safe readable text instead of monopolizing the renderer.
- Workspace tools, dialogs, trusted overlays, and terminal resources retain their focus, ownership, and native-preview suspension behavior across lazy-loading boundaries.

### Less background runtime and persistence churn

- Background snapshot invalidations coalesce over a bounded 32 ms window, while authoritative command acknowledgements and explicit lifecycle boundaries still flush immediately.
- Runtime replay no longer retains redundant complete snapshots, and reconnects continue through the existing authoritative fresh-hydration path.
- Conversation-detail reads use scoped ordering indexes and a windowed latest-turn query; streamed deltas no longer rewrite conversation timestamps on every append.
- Git-artifact reconciliation reads a narrow revision instead of constructing a complete application snapshot.
- SQLite uses WAL with `synchronous=NORMAL` intentionally: committed transactions remain crash-consistent, but the newest operating-system-buffered commits are not promised to survive sudden host power loss.

### Review and release confidence

- Native previews suspend from the always-loaded trusted status boundary before a deferred provider-auth dialog can appear.
- Window creation participates directly in the concurrent startup barrier so an early renderer or resource failure is observed immediately.
- Architecture checks, lint, four TypeScript projects, 1,573 unit and integration tests, 177 portable provider contracts, 40 Electron scenarios, production audit, renderer bundle budgets, and exact-head Linux, macOS, and Windows packaging gates protect the release.

## 0.0.15 — 2026-07-30

### Long conversations stay responsive

- Live provider activity now updates conversations through bounded shell, message, commentary, and run projections instead of repeatedly reloading the complete runtime snapshot and transcript.
- Timeline construction reuses stable message, plan, activity, and subagent inputs, estimates render weight incrementally, and limits elapsed clocks to visible active work.
- Historical execution details stay out of the DOM until opened, while activity-heavy conversations virtualize from their real content weight instead of waiting for a fixed turn count.
- Scroll-anchor restoration is time-bounded, and the long-conversation minimap previews each user request on hover or keyboard focus so distant turns are easier to recognize.

### Durable streaming with less write amplification

- Streaming commentary persists before it is shown, but coalesces appends on a measured 240 ms cadence instead of rewriting a growing message roughly every animation interval.
- Message, conversation, execution-ledger, workspace-run, and snapshot updates retain authoritative ordering across terminal settlement, renderer reconnects, follow-ups, and restart recovery.
- Live commentary, activities, subagent traces, and terminal text remain visible until authoritative detail has actually hydrated them, including when a refresh times out or disconnects.
- Approval and provider-question lifecycle changes project into an already loaded turn without replacing its transcript or restoring full-detail reload churn.

### Claude and Duo finish cleanly

- Claude SDK turns settle when the authoritative final result arrives instead of waiting indefinitely for optional idle behavior.
- Delegated Claude work tolerates roster and terminal-notification reordering, consumes the terminal edge when it exists, and uses bounded quiet and iterator-cleanup fallbacks when it does not.
- Follow-up messages stay inside the active turn without duplicating the visible assistant prefix.
- Duo setup has stronger hierarchy and contrast, clearer Route A and Route B ownership, and model palettes that remain visible and keyboard-operable outside their route cards.

### Small details remain truthful

- Persisted plans remain available in both primary and split Plan panels after hydration and unrelated shell updates.
- Historical attachments distinguish images, PDFs, and other documents instead of relabeling every attachment as an image.
- Saved prompt previews safely truncate long unbroken text while preserving the full prompt in an accessible tooltip.
- Failed background refreshes preserve the last ready conversation instead of replacing it with a passive “request took too long” reload state.

### Release confidence

- Architecture checks, lint, four TypeScript projects, unit and integration coverage, portable provider contracts, Electron E2E, production dependency audit, three-OS packaging, package smoke, Electron fuse verification, checksums, and provenance protect the release.

## 0.0.14 — 2026-07-29

### Two agent perspectives from one prompt

- A lightning action beside New chat configures exactly two independently named chats from one shared prompt, with a separate project, provider route, reasoning level, and access mode for each side.
- Duo reuses Inertia's real model chooser, readiness checks, conversation creation, and split-workspace ownership. Cross-project pairs keep independent files, Git review, terminals, plans, previews, approvals, questions, drafts, and provider sessions.
- An optional bounded default Duo stores only safe chat names and route identity. It never copies prompts, projects, credentials, provider options, or secrets, and warns when both agents will edit the same checkout.
- Partial creation and ambiguous delivery stay honest: an acknowledged survivor can continue, duplicate submission is blocked, and uncertain delivery requires an authoritative refresh instead of risking duplicate chats.

### Drafts and daily workspace flow

- Adding a project now opens a recoverable unpersisted draft immediately. Sidebar search shows only matching active conversations, long pasted requests can collapse without losing scroll position, and IME composition can no longer send accidentally.
- A bounded prompt stash keeps up to 12 unfinished text prompts with their exact safe route identity for later use in either split pane. Attachments and credentials deliberately remain outside the stash.
- Project-file references in answers open directly in Files. Supported text files can be edited in a focused dialog that verifies the content has not changed before saving.
- Expanded folders survive refresh when still present, nested repository changes remain scoped to their real repository, and workspace tools stay owned by the exact chat that requested them.

### Truthful goals, skills, and delegated agents

- Codex-native goals and Inertia-local objectives are persistent, separately attributed, reconnect-safe, and never injected or relabeled as one another.
- Codex and Claude skills are discovered through the selected route, attached only to the next turn, revalidated at the privileged execution boundary, and represented without exposing provider paths, contents, or credentials.
- Compact Codex and Claude subagent trees preserve provider-reported parentage, status, continuation, and terminal state. Guide parent prepares an ordinary parent follow-up; direct Stop appears only for supported live Claude tasks.
- Provider plans no longer open the Plan tab automatically. Goal and skill state remains independent across split chats, themes, narrow layouts, and keyboard navigation.

### Faster long conversations

- Conversation virtualization now considers estimated render weight, so activity-heavy histories no longer wait for a fixed 40-turn threshold. The reproduced 36-turn, 1,224-activity fixture mounts fewer than 24 timeline rows.
- Closed historical tool output and run details are unmounted instead of merely hidden. Large command payloads return only when their disclosure is opened.
- Streaming commentary uses a lightweight text path and a measured 240 ms persistence/projection cadence, then settles into full safe Markdown. A deterministic 100,000-character stream reduced persistence flushes from 98 to 7 without losing content.
- Stream updates persist before projection, batch message and conversation state transactionally, and flush at lifecycle and hydration boundaries so restart recovery and two-renderer exact-once delivery remain authoritative.
- A reproducible loopback WebSocket compression benchmark is now documented. `permessage-deflate` remains disabled until repeated cross-platform evidence shows that reduced snapshot bytes outweigh the CPU and memory cost.

### Clearer contrast and state

- Light and dark themes now share semantic contrast, border, selection, focus, disabled, and status-surface tokens across the transcript, composer, activity, sidebars, settings, model chooser, split workspaces, diffs, attachments, and notifications.
- Secondary text and boundaries are more readable without turning the interface into stacked panels. Hover, selection, focus, approvals, questions, warnings, failures, and success states remain distinguishable through text and shape as well as colour.
- Numeric WCAG regression coverage and refreshed original-resolution screenshots protect the intended contrast across interface scales and response densities.

### Reliability across providers, files, and Git

- Conversation-bound sends, imports, pickers, draft restoration, previews, Stop actions, provider callbacks, and delayed responses now retain exact ownership across rapid A → B → A navigation and cross-project split use.
- Git reversal is serialized per canonical repository, workspace traversal pins directory identities, and malformed, duplicated, empty, oversized, or unrepresentable provider interactions fail closed.
- OpenCode startup, authentication, requests, interactions, and cancellation are bounded per run. Codex App Server, Cursor ACP, one-shot CLI, maintenance, Git, and supervised-runtime process trees must be confirmed stopped before a terminal success or cancellation can settle; Claude SDK tasks use bounded interrupt/abort acknowledgement.
- Interrupted runtime projections reconcile atomically, packaged shutdown waits for runtime and attachment cleanup, and Windows process-tree handling uses explicit system executables and observable confirmation instead of trusting a launched kill command.

### Security and release confidence

- Filesystem and Git commands carry short-lived, owner- and purpose-bound secure-file authorities. Main revalidates containment, inode, mode, and digest at the operation boundary, while replacement journals preserve crash-safe recovery.
- Attachments remain opaque, privately stored, inode-pinned, content-verified, bounded, and lifecycle-owned. Native previews use isolated sessions and suspend before trusted overlays paint.
- Provider output, approvals, goals, skills, subagents, credentials, runtime capabilities, and diagnostics preserve their existing least-authority and redaction boundaries. Full Access remains the only explicit opt-in transfer of unrestricted provider authority.
- The final release candidate is gated by architecture and lint checks, four TypeScript projects, unit and integration tests, portable provider contracts, Electron E2E, production dependency audit, three-OS packaging, package smoke, Electron fuse verification, checksums, and provenance.

## 0.0.13 — 2026-07-28

### Two chats, two complete workspaces

- Any second chat can open beside the current one, even when it belongs to another project. Each pane keeps its own draft, provider route, transcript, files, Git review, changed-file context, terminal sessions, plan, preview, and actions.
- Split chats can be resized side by side or stacked in a narrow window. Promoting a chat changes only its visual position, preserving both conversations' terminals, previews, attachments, drafts, and provider context.
- Workspace tools move below each split chat so both projects retain usable height. Each pane remembers its own selected tool and size, while terminals stay alive after their first activation as the user moves between Changes, Files, Plan, and Preview.
- Conversation detail subscriptions, pending approvals and questions, delayed Git/files/review responses, reversible Undo handles, activity actions, and native preview requests now carry explicit pane ownership so closing or switching one project cannot lose its controls or replace or navigate the other.

### A useful workspace summary without permanent tool weight

- A compact Environment summary is the default workspace surface, bringing the current project, Git branch and changes, active work, delegated agents, and recent context into one calm disclosure.
- Files, Changes, Terminal, Plan, and Preview remain one click away but start compacted on a fresh install. Settings can restore the previous tools-first startup for users who prefer it.
- Activity now groups only the latest meaningful provider operations beneath the owning agent run, keeps manual source-control work independent, and leaves the complete bounded history available on demand.
- Provider-reported five-hour and weekly limits can notify at 25%, 15%, and 5% remaining. Notifications are route-scoped, deduplicated, freshness-aware, and remain silent when a provider does not report an authoritative quota.

### Attachments and previews that behave like desktop tools

- Pasted and selected images open in a larger accessible preview before sending, while PDFs have an embedded preview plus an explicit external fallback for Linux environments without a usable Chromium PDF viewer.
- Every pending attachment can still be removed individually. Clipboard MIME recovery, opaque attachment capabilities, digest verification, bounded reads, cleanup, and provider input ownership remain enforced.
- Two native project previews can run independently at once. Navigation, history, bounds, redirects, downloads, permissions, modal occlusion, conversation changes, and shutdown are now brokered by owner and conversation context.
- Closing Inertia destroys native previews before the supervised runtime settles, preserving live terminal sessions during normal use without delaying application shutdown.

### Release confidence

- The release candidate passes architecture checks, standard and type-aware lint, four TypeScript projects, 1,154 unit and integration tests, 114 portable provider tests, 37 Electron end-to-end scenarios, packaged-app smoke, Electron fuse verification, strict macOS bundle verification, and the production dependency audit.
- Cross-platform coverage includes wide and stacked split chats, different project roots, independent terminal IDs and working directories, dual native previews, attachment modal ownership, compact startup, quota thresholds, activity grouping, reconnect sequencing, and accessible focus restoration.

## 0.0.12 — 2026-07-28

### Faster evidence that a change is safe

- Renderer interaction tests now run in a real lightweight DOM, covering command-palette focus, filtering, selection and reset, global-shortcut ownership, delayed terminal focus, and disclosure lifecycles without waiting for a packaged desktop run.
- The Electron end-to-end gate keeps all 35 platform-level scenarios while splitting the former 5,552-line release spec into independently seeded feature suites for the shell, settings, workspace, palette, review, terminal, activity, layout, and transcript.
- Linux CI now measures every TypeScript source file—including files no test imports—and enforces conservative global and renderer coverage floors. macOS, Windows, and Linux continue to run the ordinary unit and packaged-app gates.
- Type-aware promise checks now catch floating, misused, and incorrectly awaited promises alongside the existing React hook and correctness rules.

### Guardrails that shape the repository

- Architecture validation now parses the complete source import graph—including dynamic imports with import attributes—resolves TypeScript aliases and runtime `.js` specifiers, rejects cycles and invalid layer direction, and derives compatibility-facade boundaries from structure instead of a growing path list.
- The runtime process protocol now lives in the shared Node layer used by Electron main and the supervised utility runtime, removing the last server-to-main dependency.
- Uniform source, test-case, and test-support ceilings replace hand-maintained per-file budgets, so a failing guardrail cannot be satisfied by appending another exception.
- Test TypeScript projects now cover the complete unit and Electron suites without hand-enumerating whichever renderer components a test happens to import.

### More predictable onboarding and provider maintenance

- Node.js 22 is declared for contributors, provider-facing SDK versions are exact, Dependabot handles routine dependency and GitHub Actions updates, and a secret-free weekly canary checks the latest Codex, product-shaped Claude configuration, Cursor, ACP, and OpenCode surfaces before provider drift reaches a release.
- The repository now includes private security-reporting guidance, privacy-aware bug and pull-request templates, a concise coding-agent guide, and a troubleshooting path built around Inertia's sanitized runtime diagnostic report.
- Package builds generate deterministic production-dependency notices and include Inertia, Electron, and Chromium license material with every desktop artifact.
- English-only interface dates, clocks, compact numbers, and quota reset labels now use one explicit locale instead of mixing English and operating-system formatting in the same view.

## 0.0.11 — 2026-07-28

### A foundation that is easier to change safely

- Codex App Server execution and backend-profile management now live in bounded protocol, event, configuration, lifecycle, discovery, and runtime modules instead of growing inside two giant files.
- The workspace scene, global shortcuts, update flow, review matching, runtime diagnostics, and provider controls have clearer ownership and smaller renderer update surfaces.
- Architecture checks now enforce production file and import ceilings, persistence cycle boundaries, React hook rules, and lint coverage for tests as part of the normal check.
- Database migrations use validated SQL identifiers, Git failure classification is locale-independent, and compatibility facades remain thin enough to preserve the existing V0.0.10 workflow and history.

### Large and rootless workspaces feel first-class

- Projects without a root Git repository can discover nested module repositories beyond the old 64-repository cutoff, report the true bounded result, and choose how many repositories to display.
- Nested repositories keep their own review marks, notes, questions, selective reverts, stale-target reconciliation, and repository identity throughout the review flow.
- Large repositories load a selected file's diff directly while still validating its fingerprint against the complete repository state; nested review marks can no longer satisfy a root commit warning accidentally.
- Automatic checkpoints preserve sparse-checkout boundaries, ignored files, staged index content, exact working-tree bytes, and unusual paths without running repository clean/smudge filters or reference hooks.

### Calmer cross-platform work

- Windows transcript spacing and model-selection geometry, Linux streaming-caret placement and readability, composer breathing room, and narrow layouts received another platform-specific pass.
- Settled transcript rows keep stable identities, background work animation pauses when the window is inactive, and tool activity remains smooth during long or rapidly updating runs.
- Supported provider CLI updates and Inertia release notices remain visible through reconnects without duplicating an operation or installing anything silently.
- Full Access is documented as the provider-level safety bypass it is, including Codex's unrestricted sandbox/approval configuration and Claude's permission-skipping mode.

### Security and release confidence

- Automatic Git inspection disables repository-controlled filesystem monitors, external diff drivers, text conversion, executable filters, and hooks while preserving ordinary explicit Git workflows.
- Embedded previews accept only literal loopback origins; remote HTTPS links open externally, and attachment previews revalidate ownership, containment, type, size, and content digest before returning exact bytes.
- Signing credentials are scoped only to their matching release runner, support reports retain their newest bounded diagnostics, and local security reports remain outside the repository.
- The final release candidate passed architecture checks, lint, typecheck, 1,070 unit and integration tests, 114 portable provider tests, 35 Electron end-to-end tests, production dependency audit, native package smoke, Electron fuse verification, and macOS bundle verification across macOS arm64, Windows x64, and Linux x64.

## 0.0.10 — 2026-07-27

### A stronger foundation without changing the workflow

- Inertia's largest renderer, runtime, database, Git, transcript, composer, provider, and shared-contract files are now split into focused modules with clear ownership.
- Compatibility boundaries preserve the behavior and stored history from 0.0.9 while making individual features easier to understand, test, and change safely.
- New architecture checks catch oversized core files, dependency cycles, misplaced command ownership, and accidental imports through compatibility facades before they reach a release.
- Persistence migrations and repositories now live in explicit domains, keeping projects, conversations, turns, usage, Git artifacts, reviews, provider metadata, settings, and recovery state independently testable.

### Smoother daily work across every platform

- Model Favorites now save the useful route as one preset—including harness, backend, model, and reasoning—while the chooser opens directly on those choices instead of an unnecessary All view.
- Provider setup can detect supported CLI updates, explain the official update route, run it inside Inertia, show bounded progress, and keep the operation available after a renderer reconnect.
- Windows transcript spacing, model-row hover geometry, first-message readiness, Linux readability, composer breathing room, and narrow-layout behavior received a focused cross-platform pass.
- Tool activity keeps its restrained workstream presentation with lower-cost animation and more stable scroll anchoring during long or rapidly updating runs.
- Initial Git refresh failures are now reported instead of leaving an unexplained empty Changes view, and recursive Files refreshes no longer retain stale nested folders.

### Safer attachments and more reliable lifecycles

- Pasted and selected attachments now cross the renderer boundary as opaque capabilities rather than arbitrary paths. The runtime independently verifies the app-owned location, identity, type, size, and content digest before a provider can use them.
- Attachment ownership follows renderer, runtime, retry, cancellation, restart, and shutdown lifecycles so removed or orphaned files cannot silently escape the retained-storage limit.
- Provider completion settles and reaches the interface before optional Git capture or attachment cleanup, so Stop and working states disappear when the provider actually finishes.
- Active provider updates survive reconnects, rejected submissions keep safe retry ownership, and interrupted runtime cleanup remains conservative until process exit is confirmed.

### Release confidence

- Architecture checks, linting, typecheck, 1,002 unit tests, 113 portable provider tests, 35 Electron end-to-end tests, packaged-app smoke tests, Electron fuse verification, dependency auditing, and strict macOS bundle verification protect the release.
- Linux x64, Windows x64, and macOS arm64 continue to build from the exact release tag with checksums and build-provenance attestations.

## 0.0.9 — 2026-07-27

### A minimal workstream instead of stacked chat panels

- The conversation now reads like a calm engineering document: a lightly tinted request, chronological agent commentary, compact operational activity, a clean final answer, and quiet supporting details.
- Commentary continues to break tool activity into its real sequences. Adjacent calls can fold together without reordering work or hiding failures, warnings, approvals, or provider questions.
- Successful historical turns no longer repeat a prominent `Worked for…` row above every answer. Status, duration, copy, and run details settle into the answer footer while important exceptional work remains visible.
- Raw command output and large diagnostics stay inside bounded execution details instead of taking over the primary transcript. Interrupted transport work is distinguished from a genuine provider or tool failure.
- Active work uses a restrained motion-aware wash, while completed history remains static and reduced-motion preferences are respected.

### One composer, faster model and context choices

- The composer is now one cohesive bottom dock with the multiline prompt, attachments, model, reasoning, access, mode, context, and Send or Stop controls sharing one restrained surface.
- The selected model opens an anchored searchable palette with provider and harness filters, favorites, keyboard navigation, compatibility explanations, and truthful backend identity.
- Incompatible harness, backend, endpoint, or configuration changes still require a clearly explained new chat, so a provider session is never presented as transferred between routes.
- Context and usage now live behind one compact circular control. The popover separates context occupancy, processed tokens, quotas, reset timing, freshness, and unavailable provider data without borrowing limits from another backend.
- Pasted or uploaded images and documents receive secure previews before sending and can be removed individually. Validation, bounded reads, project-path rules, and cleanup remain enforced.

### Real projects, repositories, and delegated work

- Files can be explored recursively with lazy folder loading, project-wide search, keyboard tree navigation, safe previews, and refreshes that invalidate stale nested listings.
- Changes discovers bounded nested Git repositories, groups their modified files by real repository identity, and keeps the review surface compact when workspace tools are narrow.
- Expected non-Git workspaces no longer receive noisy turn-artifact warnings, while partial, expired, truncated, or genuinely failed history remains honest.
- Project rows include a quick New chat action without restoring the repetitive sidebar entry points removed in earlier releases.
- Claude delegation and provider subagent activity remain connected to the parent turn. Follow-up messages stay inside the authoritative active turn, and supported usage information continues to update without implying that context transfers between agents.

### Faster settlement and stronger heavy-run recovery

- A turn stops appearing active as soon as its provider reaches a terminal result. Git artifact capture can finish separately without leaving Stop or the working animation on screen.
- Build mode now encourages direct, action-biased execution while preserving investigation, approvals, sandboxing, recovery, and Plan mode.
- Codex App Server transport accepts safely bounded larger protocol messages, keeps aggregate output limits, classifies process and protocol interruptions, and retains sanitized technical details for diagnosis.
- Cross-platform coverage now exercises the complete Minimal Workstream, composer, model chooser, context control, attachments, delegated agents, recursive files, nested Git repositories, transport cleanup, responsive layouts, accessibility, packaging, Electron fuses, and native app smoke.

## 0.0.8 — 2026-07-26

### A conversation that follows the work

- Provider commentary and tool activity now appear in the order they actually happened, so the transcript can show an update, the calls it led to, the next update, and the final answer as one understandable sequence.
- Only adjacent calls are grouped. Commentary naturally separates one stretch of work from the next, while failed, cancelled, waiting, or important actions stay visible.
- Streaming prose remains visibly in progress and is promoted to the final answer only when the turn settles, preventing an early update from being mistaken for the completed response.
- Completed work folds into a lighter elapsed-time and action summary without turning the conversation into a stack of panels.
- Requests, approvals, provider questions, plans, reasoning summaries, execution details, checkpoints, and Git artifacts keep their established place in the turn.

### Calmer at every transcript size

- Long conversations use more accurate virtual row estimates for Markdown, code, tables, activity groups, narrow layouts, and expanded details.
- Scroll anchoring, jump-to-latest behavior, keyboard turn navigation, reduced-motion preferences, and live-region announcements remain stable while streamed content changes height.
- Responsive coverage now validates wide, stacked, and compact workspaces as well as long transcripts, streaming answers, grouped activity, settled work, motion preferences, and accessible labels.
- The main workspace, light theme, search palette, and README screenshots received a fresh visual validation pass.

### Release confidence

- The complete typecheck, unit, provider protocol, end-to-end, packaged-app, Electron-fuse, and macOS signature checks run against the release candidate.
- A repository-wide threat model and framework-specific security review found no critical or high-severity implementation defect. Security reports remain outside the repository.
- Production dependencies audit clean. A transitive advisory remains limited to the build-only packaging toolchain while the project waits for a compatible upstream fix rather than forcing an unsafe downgrade or override.

## 0.0.7 — 2026-07-26

### Trustworthy history for every agent request

- Every request now has a durable turn record with its original agent harness, model backend, model, lifecycle, and terminal result instead of reconstructing identity from the latest conversation state.
- Read-only answers about selected diff lines stay beside the matching hunk with their exact backend and model attribution instead of becoming ordinary conversation history.
- Legacy and interrupted work is recovered honestly. Missing attribution or incomplete repository history remains visibly unavailable or partial rather than being guessed.
- In Git workspaces, Inertia records before-and-after repository snapshots for each turn and stores a bounded, content-addressed patch. Historical changes can be opened and compared after later edits or a restart without reading the current working tree as if it were the past.
- Repository and worktree identity are checked across capture. Truncated patches, missing snapshots, moved worktrees, and failed captures preserve their real completeness state.
- Conversation lists now load authoritative lightweight metadata separately from heavier message, activity, plan, checkpoint, and Git-artifact detail. Stale detail responses cannot replace the conversation currently being viewed.
- Runtime mutations carry an ordered sequence cursor. Reconnects replay only committed updates after that cursor, while generation changes fall back to a complete snapshot without duplicating work.
- Stable transcript rows and incremental projection keep histories with hundreds of turns and thousands of messages responsive, including after runtime restart and recovery.

### Explicit model backends without hidden context transfer

- Agent harness, model backend, and model selection are now separate parts of one authoritative execution route. Native providers continue to use their own backend unless an explicitly compatible profile is selected.
- Settings can create, validate, probe, enable, disable, and choose custom backend profiles with explicit endpoints, authentication, model catalogs, context windows, and Claude tier routing.
- Plain HTTP is rejected except for exact loopback development endpoints. Unsafe URLs, malformed models, incompatible harness and protocol pairs, stale probes, and ambiguous defaults are rejected before launch.
- Custom backend credentials are encrypted through macOS Keychain, Windows DPAPI, or Linux Secret Service and never stored in the application database. Credential generations prevent a replaced or deleted secret from being confused with an earlier execution route.
- The built-in Kimi coding profile runs only through the verified Claude harness route and accepts only its supported endpoint, model IDs, and documented context choices.
- Existing conversations retain their original route even if a profile is edited or removed. Supported model changes on the same backend may continue in place; changing harnesses, backends, endpoint identity, configuration revision, or credential generation requires a clearly separated new chat.
- Backend launch environments are scoped per run so concurrent native and custom sessions do not inherit one another's endpoints, models, or credentials.

### Restart, migration, and release confidence

- Database migrations now preserve authoritative turns, execution identity, runtime sequencing, backend profiles, and historical Git artifacts while retaining the full fixture chain from earlier releases.
- SQLite write failures do not consume sequence numbers or expose partial runtime mutations, and credential failures stay contained to the affected backend.
- Coverage now includes long-history projection, restart and replay, turn-artifact persistence, profile deletion history, credential isolation, route boundaries, custom Codex backends, Kimi through Claude, and concurrent backend launch isolation.
- Cross-platform contracts continue to validate Windows Codex discovery, Linux package identity and resources, hardened Electron fuses, packaged-app startup, and exact-tag release assets without adding another agent provider or changing application identity.

## 0.0.6 — 2026-07-23

### A clearer way into every project

- Fresh installs now open directly on the project picker instead of creating an example project and conversation.
- Each project has one consistent New chat entry point. The empty project view explains the next step without repeating the same action throughout the sidebar.
- Project navigation now separates Projects from Work: Projects keeps the repository tree calm, while Work prioritizes conversations that need attention, active runs, and a bounded recent history.
- Completed background work, unread results, settled threads, archived conversations, and failures are easier to distinguish without leaving permanent noise behind.
- Search, keyboard navigation, focus handling, and compact drawer behavior remain predictable across both navigation modes.

### Agent work that is easier to follow

- Live reasoning and tool activity now read as one compact provider run, followed by a clearly separated final answer.
- Completed activity can fold into a quiet summary while failed, cancelled, waiting, or important work remains visible.
- The Runs surface prioritizes approvals and provider questions before active and recent work, with only the actions each run can actually perform.
- Conversations keep the provider they started with after the first message. Switching to a different agent now requires a new chat so provider-owned context is never implied to transfer.
- Usage presentation responds more carefully to the available space and to whether the provider has supplied a meaningful report.

### Smoother desktop behavior

- Windows and macOS resolve the saved or system theme before the first visible paint, reducing mismatched background flashes while the renderer starts.
- Native window backgrounds use only validated cached theme values and safely fall back when that cache is missing or invalid.
- Sidebar transitions, titlebar spacing, composer controls, panel boundaries, and agent transcript density received another responsive pass.
- End-to-end coverage now starts from a genuinely empty installation and exercises project creation, Projects and Work navigation, prioritized runs, theme bootstrap, and common workspace sizes.
- The cross-platform suite also verifies Windows Codex discovery through safe Unicode npm shims and keeps timing-sensitive macOS layout checks isolated from later tests.

## 0.0.5 — 2026-07-23

### Review changes with confidence

- Changes is now a complete review workspace with per-file navigation, insertion and deletion totals, line wrapping, whitespace filtering, and a layout that remains usable in narrow side panels.
- Select one line or a range and ask a read-only question, request a focused revision, save a local note, or add the exact selection to the next prompt.
- Review questions always run in a fresh read-only agent turn, even when the main conversation is in Build mode with Full Access.
- Selected revisions create a recovery checkpoint first and clearly explain that the selection is the requested focus rather than an unsafe promise that surrounding code can never be touched.
- Selective revert now handles staged, unstaged, and mixed changes without discarding unrelated work. It revalidates the complete diff, file, hunk, selected lines, and both Git layers before writing.
- Every selective revert creates an immediate recovery backup and offers Undo. Undo refuses to overwrite later file or index changes.
- Line endings, final newlines, executable permissions, and the distinction between staged and working-tree content are preserved.
- Conflicts, renamed or deleted files, untracked files, symbolic-link type changes, binary content, stale selections, and truncated diffs are rejected honestly when a safe line-level reversal cannot be guaranteed.
- Agent-generated change summaries cover every current file and hunk in an isolated, tool-free review session. Compact hints flag visible behavior, regression, security, migration, test, performance, or documentation concerns without presenting them as established facts.
- Review summaries are discarded if the diff changes while they are running. Oversized, incomplete, duplicated, malformed, or timed-out results are never saved.
- Files and hunks can be marked reviewed, filtered by review state, and navigated with Previous and Next controls. Review progress persists across restarts and becomes stale when its target changes.
- Local notes can be attached to a file, hunk, or selected lines, edited later, returned to the prompt, or used to request a revision. Changed targets keep their note but mark it stale.
- The commit dialog can stage and commit only checked paths, preserves unrelated staged work, and warns when selected hunks have not been reviewed.

### Conversations that stay readable

- Assistant responses now render safe GitHub-flavored Markdown with headings, lists, task lists, links, tables, and fenced code.
- Code blocks support syntax highlighting, per-block wrapping, and one-click copy. Tables can be copied as Markdown or CSV.
- External links open outside Inertia, project-file links open through the local desktop bridge, and unsafe HTML, protocols, path traversal, and escaping file links are blocked.
- Streaming responses remain structurally stable while a code fence is still being written and switch to highlighting only when it is safe.
- Each user request, reasoning summary, tool activity, approval, question, system message, final answer, and recovery checkpoint is grouped into one chronological turn.
- Successful tool work can collapse into a quiet elapsed-time summary, while failures, cancellations, unsupported actions, and important warnings remain visible.
- The latest settled turn can show a current changed-file summary, and any answer can be copied directly.
- Transcript following no longer pulls the view away while reading older work; a Jump to latest control appears instead.
- Response density, default code wrapping, completed-work collapsing, changed-file summaries, timestamps, and live thinking visibility now persist as preferences.

### Activity-first projects and workspace control

- A new Activity Center groups agents, checks, services, and source-control work with live elapsed time and clear running, waiting, completed, stopped, and failed states.
- Waiting work distinguishes an approval from a provider question. Supported actions include opening the thread, folder, terminal, or service preview, plus stop, retry, rerun, failure details, and dismiss.
- Activity survives restarts, while interrupted runs are recovered without pretending their old processes are still stoppable.
- Project navigation now offers Classic and Activity-first modes. Active, waiting, failed, completed, unread, settled, and archived work remain visually distinct.
- Completed background work gains an unread marker until visited. Finished threads can be settled into history, restored to active work, archived, renamed, or deleted when safe.
- Projects are grouped using canonical Git identity and repository-relative paths rather than matching display names. Repository, repository-plus-folder, and separate grouping modes are available globally and per project.
- Search and keyboard navigation work across the new project and activity models, including wrapping arrow navigation and Home/End movement.
- Turn checkpoints can restore the project to its state before that request after active work has stopped.

### Provider behavior, usage, and setup

- Approvals, questions, plans, cancellation, activity, and failure handling now share one provider-neutral contract while retaining each provider's real capabilities.
- Codex, Claude, Cursor, and OpenCode interactions update existing lifecycle records instead of producing duplicate activity rows.
- A provider known to be unavailable is rejected before a user turn is persisted, then refreshed so the visible setup state remains accurate.
- Provider authentication runs in an owned terminal and refreshes installation, account, model, and capability state when it exits.
- Windows Codex discovery now checks official standalone installs, custom Codex locations, npm, pnpm, Bun, Volta, PATH, and `where.exe`, validates candidates, and selects a working executable.
- Windows command shims support Unicode paths, spaces, and parentheses without enabling generic shell execution or treating arguments as command text. A manually selected Codex executable always takes precedence.
- Settings show the selected Codex executable, allow a validated manual override, and report installation, sign-in, and App Server support separately.
- Usage can be expanded, compact, or hidden. Context occupancy, provider-defined processed-token totals, quota windows, reset timing, freshness, and cached provenance remain distinct.
- Missing or zero context limits, unavailable quotas, stale refreshes, and out-of-range provider values are shown honestly instead of producing invented capacity or misleading meters.

### Desktop polish, privacy, and release reliability

- The composer gained cleaner cascading menus for project actions, providers, models, reasoning, mode, and access. Menus dismiss on outside click or Escape without forcing a selection.
- Selected diff context and image attachments remain visible before sending, with clear removal controls and enforcement of the real message-size limit.
- Interface scale now supports Compact, Default, Comfortable, and Large across navigation, messages, controls, files, and diffs, independently from terminal text size.
- The visible Light/Dark quick toggle, System theme behavior, panel boundaries, narrow layouts, send-button containment, request cards, commit-dialog focus, and macOS titlebar branding received another responsive pass.
- Local runtime diagnostics record only bounded lifecycle and failure metadata. Prompts, source, token values, credentials, capabilities, and raw local paths are excluded or redacted.
- Diagnostic files use private permissions, rotate at 256 KB, expire after seven days, and can be revealed from Settings without affecting app startup if logging fails.
- The app preserves canonical project identity, review state, notes, response preferences, activity, provider sessions, streamed answers, plans, reasoning, usage, and metadata through database migrations and restarts.
- Application icons now come from one deterministic vector mark with complete platform sizes. Linux packages validate desktop identity, icons, scaling behavior, and the bundled runtime resource.
- CI and exact-tag releases exercise macOS arm64, Windows x64, and Linux x64 with locked installs, typechecks, unit and provider protocol suites, Electron end-to-end tests, dependency auditing, native packaging, hardened Electron fuse checks, and packaged-app smoke tests.
- Release publication revalidates the exact tag, verifies platform assets, preserves the complete macOS signature, normalizes the Windows installer name, publishes checksums without replacing existing files, and records build provenance attestations.

## 0.0.4 — 2026-07-22

### First-class provider runtimes

- Codex conversations now use the versioned app-server protocol in every access mode instead of falling back to the legacy CLI path.
- Claude, Cursor, and OpenCode now run through their native SDK or ACP integrations, with provider-owned sessions, streaming, approvals, questions, plans, reasoning, usage, attachments, model choices, and cancellation when supported.
- Provider-specific capabilities are explicit, so an unavailable feature is reported honestly instead of being silently emulated by another runtime.
- Usage accounting now preserves each provider's real scope: context occupancy, run totals, session totals, or thread totals are no longer presented as interchangeable values.

### A resilient local runtime

- Database, terminal, WebSocket, and provider work now live in a supervised Electron utility process instead of the main process.
- If that runtime crashes, Inertia keeps the window open, rotates its local connection capability, recovers interrupted work safely, and reconnects without duplicating a live worker.
- App shutdown now gives active providers time to cancel, escalates boundedly when a worker is unresponsive, and finishes through Electron's normal quit lifecycle.
- Native modules remain outside ASAR where required, while hardened Electron fuses and complete-bundle signature checks remain enforced for packaged builds.

### Metadata, interface, and release reliability

- Models, reasoning options, account limits, provider versions, and authentication state now refresh through a correlated persistent cache without presenting stale values as live.
- Usage controls stay out of the way until a provider has actually reported usage or quota data.
- Composer menus now dismiss on outside click or Escape, restore focus predictably, and preserve the current choice until a new one is selected.
- Global shortcuts now remain available while the terminal is focused, including Command Palette on Windows and Linux.
- Command Palette actions now resolve against the latest typed query, even when Enter follows input immediately on a slower desktop.
- Permission prompts now present clean native filesystem paths on Windows instead of mixed path separators.
- The frameless macOS titlebar now carries a larger, compact Inertia mark with deliberate clearance from the native window controls.
- CI now exercises Linux x64, Windows x64, and macOS arm64 with portable provider fixtures, Electron E2E coverage, dependency audits, native package smoke tests, signature and fuse checks, and exact non-clobbering release assets with attestations.

## 0.0.3 — 2026-07-22

### A more aware agent workspace

- Model and reasoning choices now come from the connected provider instead of a fixed list.
- Codex thinking summaries can appear live and remain with the conversation after a restart.
- The composer shows remaining context and account usage, including reset timing when the provider reports it.
- Provider usage is refreshed after each run so the display does not quietly go stale.

### More room to work

- Command search now covers actions, projects, and threads with full keyboard navigation.
- The project sidebar and workspace tools can both collapse, reopen, and remember their state.
- Existing panel resizers remain available, with clearer but restrained visual boundaries.
- Wide, stacked, and compact layouts received another overlap and navigation pass.

### Settings and reliability

- Settings now have focused sections for general preferences, providers, source control, keybindings, and local data.
- New controls cover thinking summaries, usage visibility, plan behavior, destructive-action confirmation, and conversation defaults.
- Provider reasoning, usage, and settings state now survive restarts through the local database.
- Desktop tests now cover search, panel persistence, settings navigation, resizers, tool tabs, previews, and multiple window sizes.
- macOS community packages now receive complete-bundle ad-hoc signing after Electron security fuses are applied, preventing an invalid-signature launch failure.

## 0.0.2 — 2026-07-22

- Connected the workspace to real local coding-agent accounts, beginning with the Codex app-server flow.
- Added streaming conversations, resumable sessions, plans, approvals, agent questions, and persistent conversation state.
- Added provider setup, resizable workspace panels, restrained glass styling, and light, dark, and system themes.
- Published native downloads for macOS, Windows, and Linux.

## 0.0.1 — 2026-07-22

- Established Inertia's Electron workspace, project navigation, conversation layout, Git tools, file browser, preview, and terminal foundation.
