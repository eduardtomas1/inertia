# Thread feel visual pass, before and after

Captures for the visual pass on `feat/visual-thread-feel`. `before/` is main at 5d0788e2, the base the branch is rebased on; `after/` is produced from the branch with the same command and the same harness. Both sets come from one permanent Playwright spec, `tests/e2e/visual-evidence.spec.ts`, run against each worktree's built bundle with the same seeded projects, chats and turns, fake providers only and no DOM edits, so the build is the only difference.

A pair is the same file name in both folders: `before/<surface>-<theme>-<width>x<height>.png` and `after/<surface>-<theme>-<width>x<height>.png`, with theme `light` or `dark`.

## Producing a set

The harness is seven Playwright specs that share `tests/e2e/support/visual-evidence.ts`:

| Spec | What it captures |
| --- | --- |
| `tests/e2e/visual-evidence.spec.ts` | The main set: transcript, composer, panels, Settings, What's new. |
| `tests/e2e/visual-evidence-structure.spec.ts` | Chat and shell structure: chat details, panel launcher, Changes layouts, terminal tabs, empty states, the sidebar's sections and rows. |
| `tests/e2e/visual-evidence-groups.spec.ts` | Chat groups in the sidebar. |
| `tests/e2e/visual-evidence-profiles.spec.ts` | Profiles: the strip under the work list, the editor, switching. |
| `tests/e2e/visual-evidence-status.spec.ts` | What needs you above the composer: approvals, questions, a secret request, usage limits, a problem with the message. |
| `tests/e2e/visual-evidence-connection.spec.ts` | The stopped local service. Its launch also answers the recovery prompt macOS can show when the service is crashed. |
| `tests/e2e/visual-evidence-recordings.spec.ts` | Short scripted flows, recorded as video. |

Every capture is its own test, named like its file (`<surface>-<theme>-<width>x<height>`), and every test launches its own app from the seed and closes it afterwards. So no capture sees what another one opened, scrolled, read or changed, a capture that fails does not affect the others, and `--surfaces` captures the same pixels as the full run. A click, a fill or an expectation that finds nothing fails after 15 seconds and names its locator; a whole surface, launch included, has three minutes. A surface also fails when the renderer logged an error while it ran, unless it declares `breaksTheApp`, as the stopped local service does.

Both builds run the same steps, so a surface without `since` has to find its way on the older build too. Find elements by role and name. Where only a class or attribute will do, check that it exists at the base commit (`git grep <class> <base> -- src/renderer`), or put the step behind `buildHas`.

### On a pull request

`.github/workflows/visual-evidence.yml` runs on Linux under Xvfb for a pull request that touches the renderer or the harness. It builds `github.sha`, which is the pull request merged onto its base, and that merge's first parent, so the two builds differ by the pull request alone even when the base branch has moved. It captures both with the pull request's harness, each side split over four runners and the recordings on one more, joins the shares and uploads:

- `visual-evidence-before` and `visual-evidence-after`: the PNG files, a `manifest.json` that names the commit that was built and lists each capture as captured, absent or failed, and the renderer chunk sizes.
- `visual-evidence-recordings`: one WebM file per flow and theme, recorded on the pull request's build only.
- `visual-evidence-comparison`: the job summary as Markdown. It lists the pairs that differ with the number of pixels that changed, the captures that are new, and the renderer chunk sizes before and after.

A capture that fails on either build fails that job; the artifacts and the comparison are still produced, and the failed tests' screenshots and accessibility snapshots are kept under `test-results/visual-evidence` and `test-results/visual-evidence-recordings`. The workflow is not a required check. It runs for draft pull requests too, and a newer push cancels the run in progress.

### By hand

After `npm run build:bundle` in the worktree being captured:

```sh
node scripts/visual-evidence.mjs --out docs/screenshots/visual-t3-2026-10/after --replace
node scripts/visual-evidence.mjs --recordings recordings --replace
```

- `--out` is the folder for the PNG files and `manifest.json`. The runner stops if `out/` is missing and asks for `npm run build:bundle`.
- `--recordings` records the flows instead, one `<flow>-<theme>.webm` for each theme the flow lists. It needs Playwright's recorder once: `npx playwright install ffmpeg`.
- `--replace` deletes the files this run would write; without it the runner refuses to overwrite.
- `--surfaces a,b` captures only the named surfaces (for example `--surfaces model-chooser,toast`) and leaves the other files alone. A name no spec has is an error.
- `--shard 2/4` captures the second quarter of the set into a folder of its own; `node scripts/ci/join-visual-evidence.mjs --out <folder> <shard folders>` joins them and refuses a set with a shard missing.
- `--appearances light` or `--appearances dark` captures one appearance.
- The runner sets `INERTIA_VISUAL_EVIDENCE_DIR` or `INERTIA_VISUAL_EVIDENCE_RECORDINGS_DIR` and runs the specs with one worker (`INERTIA_E2E_WORKERS=1`, which also gives expectations the single-instance 15 seconds), each in the Playwright project its first line names (the two that drag with a held pointer button are `primary-display`). Without those variables each spec is one skipped test, so ordinary E2E runs never launch it.

To capture an older commit with the current harness, use a separate worktree of that commit with its own `npm ci`:

1. From the branch, copy the harness into it: `node scripts/visual-evidence.mjs --install <base worktree>`.
2. In the base worktree, run `npm run build:bundle`, then `node scripts/visual-evidence.mjs --out <folder> --baseline --replace`.
3. Remove the base worktree, or delete the copied files and build output until `git status` is clean.

### Surfaces an older build does not have

A surface or flow that a release adds carries `since: "<version>"`. With `--baseline`, a build whose `package.json` version is older than that is not asked for the surface: the test is skipped and the manifest records it as absent. Without `--baseline` every surface is required, so a surface the pull request's build cannot reach fails. `buildHas("<version>")` is the same test for a step inside a surface that both builds have.

### Adding a surface or a flow

Add an entry to the `surfaces` list of the spec whose seed it needs, or to `flows` in the recordings spec. A surface starts from the freshly launched app, opens what it shows and calls `capture(name, theme, size)` once; it does not put anything back, because the app is closed after it. Opening a chat with `openChat` or `openConversation` also scrolls its transcript to the end and keeps it there until the capture; a surface that shows another position says so with `scrollTranscript("top")` or `scrollIntoTranscriptView`. A family that needs its own seeded data gets its own spec and a `visual-evidence-<family>.ts` support file, and both go in the file list at the top of `scripts/visual-evidence.mjs`.

A flow lists the themes it is recorded in. Its `prepare` steps run before the recording starts and its `run` steps are the recording, so keep `run` to the 8 to 15 seconds that show the feature. While a recording runs, Playwright holds every pointer and keyboard action for 700 ms to draw it, so a drag made of many small pointer moves goes inside `glide(...)`, which shortens that to one frame per move.

The selectors for the sidebar's rows and sections (`sidebarRow`, `sidebarSectionRows`, `workingRows`, `arrangeSidebar`) are in `tests/e2e/support/visual-evidence.ts`, so a change to the row markup or to a section's name is made there once. A surface that is about the sidebar calls `arrangeSidebar()` after it opens its chat: it sets every fold (Snoozed, Settled, and on a build before 0.0.97 the Working shelf and Earlier) and scrolls the list to its top, so the sidebar's state is written in the surface and is the same on both builds. `openConversation` folds the old Working shelf again after it opened it to reach a row.

## How the captures are made

- One Electron instance per capture and per recording, with a fresh profile and temporary data folder. Settled history is written to the runtime store before launch. The running, approval and question turns cannot be: the runtime interrupts every unfinished turn it finds when it starts. They are written once it is up, each spec's own live work included, in one immediate transaction on one connection, so the harness holds the write lock before it reads anything and never writes from a snapshot the runtime has moved past. Turn and run ids are UUIDs derived from the seed, because the window drops its connection over a reply that names a turn any other way. The window then reloads, and the launch is over when the header's Commit action is there, which needs the first Git status, and the app passes one settled sample; a surface that starts earlier can lose a menu to the status arriving.
- Codex is a fake app-server that lists two models and reports a five-hour limit at 38% used that resets two hours after the fixed clock and a weekly limit at 11% used that resets four days after it; Claude is a fake CLI that reports signed out. No real credentials and no network. The pending approval and question are delivered to the renderer as provider events on the runtime socket, the same events a provider sends.
- The window is 1440×860 and every size is a Playwright-emulated viewport at device scale factor 1: 1440×920 for every surface, plus 760×600 and 1920×1200 for `composer`, `transcript-finished` and `transcript-running`. Every capture is taken in light and in dark.
- The renderer clock is fixed at 2026-10-03 10:30 UTC, so relative ages and running timers do not move between runs. Clock times, and on a build before 0.0.97 the sidebar's day groups, follow the capturing machine's time zone.
- For screenshots `prefers-reduced-motion: reduce` is emulated, so loaders and the sidebar aurora render their static frame. Recordings keep motion on and let the clock run from the same instant, and each flow is recorded from the 1440×860 window with the pointer and clicks drawn in. Each capture waits until fonts are loaded, no finite animation runs, scroll heights, popover boxes and page text are unchanged across two stable windows, and no loading or checking text is shown (provider checks, Git status, diff and file loading, message search). A surface whose state keeps such a line for good names it with `lasting`, as the stopped local service does for its provider check. It is taken with animations disabled and the caret hidden.
- The pointer rests at the top-right edge of the window, outside any control, except on the hover captures; focus is cleared unless the surface is about focus (model chooser, command palette, composer menu, Commit dialog).
- The model chooser is opened three times before its capture. For it and the composer access menu, the harness alternately resizes the viewport by one pixel and back and closes and reopens the popover with the mouse until it sits where its own recorded placement says, and fails the run if it never does; on main a composer popover can otherwise keep a stale position from one measuring pass. A model chip that still shows a raw model id (while provider models refresh) also counts as unsettled, because the chip row reflows when the label returns.
- A transcript that is held at its top or bottom is scrolled there again just before the capture if a late composer reflow moved it. The pending approval and question are delivered again if a runtime snapshot dropped them. From 0.0.97 their sidebar rows show the pending command and the question on the second line, so the harness also delivers them again before any surface whose sidebar rows lost that line.
- The terminal capture sets the shell prompt to `$ ` and clears the screen, so no account, host or temporary path is shown. The command palette is captured with the query `export` because its empty state lists project paths under the temporary folder.

## Seeded data

Three projects: Inertia (the fixture Git workspace on `main`, with uncommitted edits to `src/components/Button.tsx`, `sample.ts` and `docs/guide.md`), billing-service and docs-site.

| Chat | Project | State |
| --- | --- | --- |
| New chat | Inertia | Empty |
| Refine the response timeline | Inertia | Working: interim prose, a finished activity group (command, read, search), a live group with an edit and a command, two running subagents with role, description, model and progress, a running thinking strip |
| Document the export format | Inertia | Finished 9 minutes ago: long Markdown answer (H2, H3, table, code block, inline-code file paths, numbered list), activity group, two finished subagents, four changed files, 92,480 of 272,000 context tokens used |
| Tighten the release checklist | Inertia | Two turns, Claude then Codex, with a context handoff |
| Run the migration verification | billing-service | Waiting for command approval |
| Choose the invoice export layout | billing-service | Waiting for an answer to a question |
| Rotate the webhook signing keys | billing-service | Failed |
| Migrate invoices to the new schema | billing-service | Three finished turns |
| Fix broken anchor links | docs-site | Finished yesterday |
| Write the theming guide | docs-site | Finished 3 days ago (Earlier) |
| Audit image alt text | docs-site | Finished 6 days ago (Earlier) |

From 0.0.97 the sidebar lists these by status: the approval and the question under Needs you, the running chat under Working, and the rest under Idle whatever their age. Before, they were listed by day with the two oldest behind the Earlier fold and the running chat in the Working shelf.

## Surfaces

Each surface is captured as `<surface>-light-1440x920.png` and `<surface>-dark-1440x920.png`; the four marked with sizes also have `-760x600` and `-1920x1200` files in both themes. The main set is 90 files, the structure set 76, the group set 40, the profile set 18, the status set 24 and the connection set 2. The sets below this section were captured before the surfaces marked 0.0.97 existed.

| Surface | What it shows |
| --- | --- |
| `welcome` | The empty New chat in Inertia. |
| `sidebar` | The work list at rest with the three-turn chat open. From 0.0.97: Needs you, Idle and Working listed inline, two-line rows with a status dot, and one header row with search behind its icon. Before: day groups with the Earlier fold open, the Working shelf closed and the search field in a row of its own. |
| `transcript-running` (all sizes) | The running turn: interim prose, activity groups, thinking strip, subagents, and Stop in the composer. From 0.0.97 the Working pill with the elapsed time sits above the composer; before, a header in the turn carried it. |
| `transcript-finished` (all sizes) | The finished turn scrolled to the end of its answer. |
| `transcript-finished-expanded` | The same chat with its turn fold opened and scrolled to the fold row when the build has one; on main, which has no fold, it matches `transcript-finished`. |
| `transcript-finished-hover` | The pointer on the end of the finished answer, for hover-only footers. |
| `transcript-user-hover` | The pointer on the finished turn's request bubble, scrolled into view. |
| `transcript-multi` | Three turns in one chat, scrolled to the top. |
| `transcript-failed` | The failed turn. |
| `transcript-handoff` | The Claude to Codex handoff divider between two turns. |
| `transcript-approval` | The pending command approval. From 0.0.97 it is the open panel above the composer with Decline and Approve once, and the turn keeps a row that points to it; before, a card in the turn. |
| `transcript-question` | The pending question with two options. From 0.0.97 it is the open panel above the composer with numbered options and no option chosen; before, a drawer in the composer. |
| `composer` (all sizes) | The empty composer under the finished chat. From 0.0.97 it is an input row over a footer with the branch on the left and one chip each for model, reasoning, access and work mode on the right. |
| `composer-filled` | Text and a PDF attachment in that composer. |
| `composer-queued` | A follow-up queued with Tab on the running chat. |
| `composer-menu` | The composer's project access menu open from the finished chat, showing the popover and the open chip. |
| `composer-reasoning-menu` | The reasoning level menu open from its chip. |
| `composer-branch-menu` | The Branches menu open from the branch chip. |
| `model-chooser` | The model chooser open from the finished chat. |
| `command-palette` | The command palette searching `export`. |
| `dialog-commit` | The Commit dialog open over the finished chat. |
| `panel-changes` | The Changes panel with the Button.tsx diff open. |
| `panel-files` | The Files panel with sample.ts open. |
| `panel-terminal` | The terminal docked under the finished chat. |
| `settings` | Settings as it opens: the category list with each category's current values. On a build before 0.0.97, the first category. |
| `settings-appearance` | Settings, Appearance. |
| `settings-chats` | Settings, Chats. |
| `settings-search` | Settings search with the query `theme` and its matches. |
| `settings-search-empty` | Settings search with a query that matches nothing. |
| `whats-new-<page>` (0.0.97) | The What's new dialog on each of its pages: `opening`, `sidebar`, `groups`, `profiles`, `composer`, `environment`, `settings`, `closing`. |
| `toast` | The error toast (Invalid command.) shown after answering an approval the runtime does not hold. |
| `background-tasks` | The running chat's Background tasks panel with its two agent cards. |

### Structure set

`chat-empty-hero`, `chat-empty-hero-switcher`, `chat-run-context`, `chat-run-context-mode-menu`, `chat-working-header`, `chat-question-drawer`, `chat-approval-row`, `chat-answer-footer-hover`, `chat-edit-from-here`, `chat-changed-files-open`, `chat-changed-files-collapsed`, `chat-failure-row`, `chat-stopped`, `chat-queued-bubbles`, `shell-details-editor-menu`, `shell-panel-empty-add-menu`, `shell-changes-stacked`, `shell-changes-two-pane`, `shell-changes-review-menu`, `shell-terminal-single`, `shell-terminal-tabs`, `settings-section-bar`, `settings-appearance-reset-confirm`, `empty-tasks`, `empty-schedules`, `empty-library-search`, `shell-header-collapsed`, `sidebar-row-hover`, `sidebar-undo-notice`, and:

| Surface | What it shows |
| --- | --- |
| `shell-details-card` | The chat details card of the finished chat. From 0.0.97 it must show the Session and Weekly meters from the fake provider's limits and the Context meter from the seeded usage. |
| `shell-details-git-menu` (0.0.97) | The card's Git menu, opened from More Git actions. |
| `shell-panel-launcher` | The workspace panel with every tab closed, showing Open a surface. |
| `sidebar-working-shelf` | The chats that are working. From 0.0.97 the Working section, listed inline after Idle and scrolled into view, with a chat waiting on its helper and a second running chat. Before, the Working shelf opened. |
| `sidebar-needs-you` (0.0.97) | The Needs you section: the approval row with its pending command on the second line, the question row with its question, and a finished chat marked unread with its dot. |
| `sidebar-settled-open` | The Settled fold opened. |
| `sidebar-snoozed-open` | The Snoozed fold opened. |
| `sidebar-compact` | The work list with Compact sidebar turned on: 40-pixel rows from 0.0.97, 50 before. |
| `sidebar-search` | The sidebar searching `invoice`. From 0.0.97 the field replaces New chat, Search and New duo in the one header row; before, it had a row of its own. |

The structure spec adds chats of its own to the seeded list, among them Split the billing service test suite (waiting on a helper), Draft the v2 changelog (running), Retire the legacy sitemap (settled) and Review the CDN cache rules (snoozed), so the Working section and both folds have something to show.

In the structure set, `chat-run-context` and `chat-run-context-mode-menu` show the composer's controls (the footer from 0.0.97, the strip under the composer before), `chat-working-header` the Working pill (the turn's header before), `chat-question-drawer` the question panel with a typed answer (the composer drawer before) and `chat-approval-row` the row the turn keeps for a pending approval (the approval card before).

### Status set

The status spec adds three chats to billing-service: Summarize the support backlog stopped at a usage limit with no reset time, Tidy the release notes stopped at a usage limit and missed its scheduled resume, and Connect the staging VMs waits for a secret the agent asked for. Every state is reached on both builds, so a pair shows where it moved: from 0.0.97 one pill above the composer carries it and opens into a panel; before, each had a place of its own.

| Surface | What it shows |
| --- | --- |
| `status-approval-collapsed` (0.0.97) | The pending approval closed to its pill. |
| `status-approval-details` (all sizes) | The approval with its other decisions open: Decline and Approve once, and Cancel turn behind the … button. Before 0.0.97, the approval card with its details open. |
| `status-pending-stepper` | Two approvals waiting in one chat: the pill shows one with 1/2 and arrows to step. Before 0.0.97, two cards in the turn. |
| `status-question-collapsed` (0.0.97) | The pending question closed to its pill. |
| `status-question-choice` (0.0.97) | The question panel after pressing 2: the second option chosen, with focus on the options. |
| `status-secret` | The secret request: the private field, Save securely and Decline. Before 0.0.97, the card in the turn and the notice above the composer. |
| `status-limit` | Usage limit reached with Continue with another model. Before 0.0.97, the row inside the composer. |
| `status-limit-missed` | Resume missed, with its reason, Resume now and Cancel resume. |
| `status-error` | A paste as plain text (with Shift held) went past the message limit and was not added: the problem as a pill. Before 0.0.97, a line inside the composer. |
| `status-error-open` (0.0.97) | The same problem opened to its full text. |

### Connection set

| Surface | What it shows |
| --- | --- |
| `status-connection` | The local service stopped, with Restart. Before 0.0.97, the banner at the top of the chat. The surface stops the service by crashing it until it is not restarted, captures it with nothing else waiting, because the model check stays quiet while the service is stopped, and restarts it so its app closes from a running service. It declares `breaksTheApp`, because the stop logs renderer errors. |

The offer of Resume at reset and Snooze until reset needs a subscription account with a reported reset time, which this fixture does not have; `tests/e2e/limit-reset-appearance.spec.ts` attaches those states to its own report.

### Group set (0.0.97)

The group spec adds three groups to the seeded chats: Invoice export holds the approval chat, the three-turn chat and yesterday's docs chat, Docs cleanup holds the two oldest docs chats, both settled, and Next sprint holds the empty new chat, snoozed.

| Surface | What it shows |
| --- | --- |
| `groups-expanded` | The group open with its three members, while a chat outside it is open. |
| `groups-active` | A member open: the active heading and rail. |
| `groups-collapsed` | The group closed. Its heading carries a cue while a member needs you. |
| `groups-collapsed-open-chat` | The group closed while a member is open, so that member stays listed. |
| `groups-heading-hover` | The pointer on the heading, showing the actions button. |
| `groups-heading-menu` | The group actions menu. |
| `groups-snooze-menu` | Its Snooze group submenu. |
| `groups-rename` | The heading being renamed. |
| `groups-chat-menu` | A chat's menu with Add to group open, the snoozed group marked Snoozed. |
| `groups-member-menu` | A member's menu, with Move to group, Move up in group, Move down in group and Remove from group. |
| `groups-drag-into` | A chat held over the group: the gap and the lifted row. |
| `groups-drag-onto-collapsed` | A chat held over the closed group's heading. |
| `groups-partial-heading` | The list filtered to one project: the heading counts 1 of 3. |
| `groups-partial-menu` | The group menu under that filter, saying its actions apply to all three chats. |
| `groups-undo-notice` | The undo notice after Pin group. |
| `groups-ungroup-undo` | The undo notice after Ungroup chats, with the chats listed outside a group. |
| `groups-join-snoozed` | The notice after a chat joins the snoozed group: Joined Next sprint, snoozed. |
| `groups-selection` | Three chats selected in Needs you and Idle, while another chat is open. |
| `groups-selection-menu` | The menu for those three chats. Settle and Snooze count two, because the third waits for an answer. |
| `groups-selection-undo` | The undo notice after the three chats move to a group together: Moved 3 chats to Invoice export. |
| `groups-palette` | Search everything with the Chat group commands for the open chat. |
| `groups-header-menu` | The chat header's menu for a member, with the same group items. |
| `groups-settled` | The Settled list open with the Docs cleanup group in it. |

### Profile set (0.0.97)

The profile spec seeds the same two groups and two profiles: Billing (teal) holds billing-service and Writing (violet) holds docs-site. A surface that creates profiles deletes them again.

| Surface | What it shows |
| --- | --- |
| `profiles-strip` | The strip at rest with All projects pressed. Billing carries a status dot because its chats are waiting for you. |
| `profiles-active` | Billing pressed: its ring, the list limited to billing-service, and the Invoice export group counting only the two members listed. |
| `profiles-editor` | The editor of Billing, opened by double-click: the name, the eight colour swatches with teal marked, and the projects with billing-service ticked. |
| `profiles-delete-confirmation` | The same editor after Delete: the question, with Cancel focused beside Delete. |
| `profiles-new` | New profile just pressed: the editor of Profile 1 with its name selected, over a list with no projects. |
| `profiles-empty` | That empty profile with the editor closed and the hint to double-click it. |
| `profiles-many-narrow` | The sidebar at its narrowest (220 pixels) with eight profiles: the chips scroll and fade at the edge they continue past, and New profile stays in view. |
| `profiles-palette` | The command palette searching `profile`: the Profiles group. |
| `profiles-keyboard-settings` | Settings, Keyboard, scrolled to the two profile shortcut rows. |

The strip at rest without any profile is in every capture that shows the sidebar (`sidebar` is the plainest), and the What's new page with its New profile button is `whats-new-profiles`. The label that names the profile after a switch stays for under a second, so it is in the `profiles-switch` recording and not in a screenshot.

### Recorded flows

| Flow | What it records |
| --- | --- |
| `whats-new` (0.0.97, light and dark) | Stepping through every page of What's new, which is already open when the recording starts, and closing it with Done. |
| `settings-search` (0.0.97, light) | Opening Settings, typing a query into its search, opening a match, going back to the same results, then opening a category from the list. |
| `status-surface` (0.0.97, light and dark) | The Working pill on the running chat, then the approval closing to its pill, opening into its panel and showing its details, then the question panel taking 2 from the keyboard and closing with Escape. |
| `groups-drag` (0.0.97, light and dark) | Dragging a chat into a group, dragging it to another place in the group, dragging it out again, then collapsing the group. |
| `groups-selection` (0.0.97, light and dark) | Selecting three chats with Ctrl-click (Cmd-click on macOS), dragging one of them into a group so all three move, then pressing Undo. |
| `profiles-switch` (0.0.97, light and dark) | Switching from All projects to one seeded profile and then the other with a click, then back to All projects and on to the next profile with the keyboard. The two-finger swipe exists only on macOS and is not recorded. |

## Identical before captures

Some `before/` files are byte-identical on purpose, because on main two surfaces show the same screen; the branch is what tells them apart in `after/`:

- `composer` and `transcript-finished` in dark at 1440×920, 760×600 and 1920×1200: both show the finished chat with an empty composer. `transcript-finished-expanded` is also identical to them in dark, and identical to `transcript-finished` in light, because main has no fold to open.
- `sidebar` and `transcript-multi` in both themes: both show the three-turn chat scrolled to the top beside the work list.

## Known variation

Two runs of the same build match byte for byte except for a few pixels by one or two colour levels: the clipped right edge of the Settings navigation text, the Files panel refresh icon, and the ellipsis icons of the composer and narrow header, whose morphing icon can settle a frame apart. The aurora behind the brand strip can also land on a neighbouring frame, which shifts the whole sidebar column by a colour level or two, and a run can leave a hover on a sidebar row it passed over. Nothing else moves between runs.

## After

`after/` is now the branch rebased onto 5d0788e2, captured with the same command; it shows every round. The notes in this section describe the first round (69688885 after the rebase): there, `welcome`, `settings-appearance` and `settings-chats` were unchanged, and in every other surface the sidebar, header and composer stayed as on main, with the differences in the transcript and the panels beside it. The second round, below, changes the composer, the floating layers and the brand strip on top of that.

- `transcript-running`: activity group summaries read as sentences (Ran 1 command, did 1 read and 1 other action; Ran 1 command, made 1 edit), and "2 agents working" becomes one subagent group row with both agents' marks, "2 working" and the elapsed time. The user bubble leaves room below it for its hover-only request meta, so the turn starts lower.
- `transcript-finished`: the turn's activity and subagents fold behind one "Worked for 2m 14s" row, the hover footer no longer repeats the duration, and the inline-code file paths in the answer become file chips with the file name and its folder (`package.json` shows the name only).
- `transcript-finished-expanded`: the fold is open, showing the sentence summary (Ran 1 command, made 2 edits and 2 other actions) and the subagent group row ("2 subagents · 2 done") above the answer.
- `transcript-finished-hover`: the footer shows only Run details; the duration moved to the fold row.
- `transcript-user-hover`: hovering the request shows its meta row (copy) under the bubble, and the fold row and file chips appear above and in the answer.
- `transcript-multi`: each of the three turns opens with its own "Worked for …" fold row, and the migration path in the second answer is a file chip.
- `transcript-failed`, `transcript-approval`, `transcript-question`, `transcript-handoff`, `toast`: the space reserved under the user bubble moves the rest of the turn down; the failure row, approval card, question card and handoff divider are otherwise unchanged.
- `composer`, `composer-filled`, `model-chooser`, `panel-changes`, `panel-files`, `panel-terminal`: the composer, chooser and panels are unchanged; the finished transcript beside or behind them shows the fold row and file chips.
- `composer-queued`: the queued card is unchanged; the running transcript above it shows the sentence summaries and the subagent group row.
- `command-palette`: the palette is unchanged; only the transcript behind its scrim sits at a different scroll position.
- `sidebar`: the list is unchanged; the open three-turn chat shows its fold rows.
- `background-tasks`: each agent card is titled by what the agent was asked to do, with "Agent · <name>" on the line below, instead of the agent's name alone; the transcript beside it shows the sentence summaries and the subagent group row.

## After (wave 3)

Captured at 26a69bc8 (the wave 3 commits are 2ddbe318 and 91e8f14a after the rebase onto ce0767c9). A repeat run matched byte for byte in 48 of 64 files; the other 16 differ by 1 to 18 pixels, almost all along one thin line through the composer's chip row, plus the Settings navigation edge and single pixels. The 1920×1200 sidebars matched their own 1440×920 sidebars in both runs. The `before/` set from ce0767c9 matches the earlier e2ebec2b set except for the same few-pixel noise, so main's 17 new commits change none of these surfaces. Against `before/`, every file changes except `settings-appearance` and `settings-chats`, where only the brand strip changes, and the sidebar list itself stays pixel-identical.

- Every capture at 1440 wide or more: the brand strip behind the Inertia mark now shows a sparse starfield over the existing aurora; at 760×600 the sidebar is hidden and the strip is not in the frame.
- `settings-appearance`, `settings-chats`: the starfield is the only change.
- `welcome`: the placeholder becomes "Ask anything. @ files, $ skills, / commands", and reasoning, access and work mode become separate chips, each with an icon, label and chevron, instead of one dotted line.
- `composer`, `composer-filled`, `transcript-finished` and the other finished-chat captures: the same chips, and the placeholder becomes "Follow up. @ files, $ skills, / commands". The composer itself stays solid.
- `transcript-running`, `composer-queued`, `background-tasks`, `transcript-approval`, `transcript-question`: with an empty draft on a busy chat, the send button becomes a filled red Stop disc.
- `composer-menu`: the access menu is a glass popover above the chips, and the Supervised chip shows its open state.
- `dialog-commit`: the Commit dialog is glass; the dimmed transcript shows faintly through its surface, and the Commit and Commit & push buttons sit on the glass.
- `command-palette`: the palette is glass over the dimmed transcript.
- `toast`: the toast is glass; the request bubble behind it shows through slightly.
- `model-chooser`: the chooser is unchanged; the composer under it has the new chips and placeholder.
- `panel-changes`, `panel-files`, `panel-terminal`, `sidebar`, `transcript-multi`, `transcript-handoff`, `transcript-failed`, `transcript-user-hover`, `transcript-finished-hover`, `transcript-finished-expanded`: the starfield and the composer chips and placeholder are added to the first-round changes.

## After (wave 4)

Both sets were captured again on main 5d0788e2. Against the previous captures on 9479f0ff, 60 of 64 files in each set match byte for byte. The others differ by a few pixels of anti-aliasing (Files refresh icon, one welcome icon, the paperclip), except `settings-chats`, whose scrollbar thumb is shorter in both sets because main's Settings → Chats page grew. Against `before/`, every surface with a composer shows the two-row layout: the message on the first row and every control on the second, one chip per control with a full-strength label, a muted icon only on the model and reasoning chips, 4px apart, the branch as the last chip instead of a line under the composer, the usage ring, More and the paperclip beside the send, and the send as an accent disc at rest that turns into the red Stop disc while the agent runs. At 760×600 every chip now fits where main folds them behind a settings button. `settings-appearance` and `settings-chats` differ only in the brand strip.
