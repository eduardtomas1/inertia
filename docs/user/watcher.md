# Watcher

A watcher is a second agent that sits beside a chat and follows its work as it happens. It is read-only unless you give it [access](#access). It reviews what the main agent does, keeps its findings in a side dock, and sends nothing to the main chat until you choose **Send**, unless you turn on [automatic sending](#send-findings-automatically).

## Add a watcher

1. Open the chat's actions and choose **Add a watcher…**. The same item is in the chat header and on the chat's row in the sidebar. You can also search for **Add a watcher** with ⌘K (Ctrl+K elsewhere).
2. Choose a [preset](#presets): **Reviewer**, **Scope guard** or **Explainer**.
3. Choose a model route. Every agent can be a [watcher](#which-agents-can-be-watchers). A route that isn't ready can't be chosen, and the dialog says why. Choosing a favorite also applies the access, mode and speed saved with it.
4. Under **Access**, choose **Read-only**, **Supervised**, **Auto-accept edits** or **Full access**. **Read-only** is the default, and the dialog says how the chosen agent keeps a watcher read-only. See [Access](#access).
5. If you chose anything other than **Read-only**, choose a **Mode**: **Build** or **Plan**.
6. Under **Reasoning**, choose the reasoning level, when the route offers levels.
7. Under **Speed**, choose **Standard** or **Fast**, when the route offers Fast.
8. Optionally add your own instructions, up to 2,000 characters.
9. Under **What the watcher sees**, choose what each check includes: the brief, activities, changed files and partial replies. The main agent's plan is shared with **Activities**.
10. Under **Send findings**, choose **Manual**, **After turn** or **Live**. See [Send findings automatically](#send-findings-automatically).
11. Turn on **Review the last turn now** to have the watcher check the chat's most recent turn right away. It is available while that turn runs and after it has completed.
12. If Private Connect is set up, choose under **On paired devices** whether the watcher follows the chat's visibility or stays hidden. See [Private Connect](#private-connect).
13. Optionally open **Budgets** and change them. See [Budgets and cost](#budgets-and-cost).
14. Choose **Add watcher**.

The watcher is its own chat, named **Watcher · *preset* · *chat title***. It works in the same checkout and branch as the chat it watches, and Inertia doesn't rename it. In the sidebar it is nested under its chat. When the watcher needs you, for example for an approval, its chat moves to **Needs you** with it, even if the chat is snoozed, and the watcher's row shows what it is waiting for. If the chat is settled, the watcher is listed there on its own.

A chat has at most one watcher, and Inertia keeps up to eight active watchers at a time. A watcher can't watch another watcher, an archived chat or a chat without a project.

## The watcher dock

The watcher opens in a dock beside the chat. When the dock is collapsed, a slim handle with the watcher's icon stays at the chat's edge; choose it (**Open watcher**) to open the dock again. The handle and the watcher's row in the sidebar show how many findings are new, such as **2 new**, when findings arrived while the dock wasn't in view. **Open watcher** in the chat's actions or in ⌘K (Ctrl+K elsewhere) also opens the dock. The dock appears only in the main window; a chat open in its own window has no dock.

The bar at the top of the dock has two lines: the title of the chat it watches, and one line with the watcher's agent, its preset and what it is doing, for example **Codex · Reviewer · Watching**. While a check runs, that line says what the watcher is doing, such as reading a file, and how long the check has run. Between checks it reads **Watching**, **Sends after turn** or **Live feedback**, depending on how findings are sent. A paused watcher reads **Paused**.

Beside the title, **Check now** runs a check without waiting. In an empty chat, send the first message to enable checks. If you attach a watcher after a turn ends, the first **Check now** reviews that turn, including its changes if you share them. Later checks cover new work. While the watcher is paused, the same button reads **Resume**. While a check of a watcher with chat access waits for an approval, the line reads **Needs your approval** and the button reads **Open chat**, which opens the watcher chat so you can answer.

If the latest check fails, choose **Open watcher chat** on the failed check to see what happened. Choose **Check now** to try again. If a review of a completed turn failed or was interrupted, the retry includes its shared changes again.

The **More watcher actions** menu holds:

- **Pause**, which stops new checks.
- **Review the last turn**, which has the watcher review the chat's latest turn again from its start, even while that turn is still running. It is unavailable while a check runs or the watcher is paused.
- **Open watcher chat**, which opens the watcher's own chat in [split view](working-side-by-side.md). There you can see each check as a **Check *N* · *K* events** row, open **What the watcher was shown**, and ask the watcher a question directly. For a read-only watcher, its composer shows **Read-only watcher**. A watcher with chat access has the usual mode, access, reasoning and speed menus there.
- **Send manually**, **Send after turn** or **Send live feedback**. See [Send findings automatically](#send-findings-automatically).
- **Hide from paired devices**, when Private Connect is set up. See [Private Connect](#private-connect).
- **Collapse**, which hides the dock. Inertia remembers this for each chat.
- **Stop watching…**, which detaches the watcher. See [Stop, detach and delete](#stop-detach-and-delete).

Below them the menu lists the watcher's access, such as **Read-only** or **Build · Full access**, and its numbers, for example **28 of 30 checks left this turn**, **2 events waiting** and **Last check 9:04 PM**. It adds **Main chat quiet since 9:04 PM** when the main chat has produced no output for 10 minutes, and **Used 48.2K tokens** once the watcher's agent has reported its token use.

Escape inside the dock collapses it and returns focus to the handle. Drag the dock's edge to resize it, or focus the edge and use the arrow keys. When the dock would leave the chat less than 360 pixels, it opens as a sheet over the chat instead. A sheet starts collapsed, stops above the composer, and collapses when you press outside it.

### Checks and receipts

With **Live** selected, the first completed tool call or command shared with the watcher can trigger a check while the main agent is working. If you share partial replies, the first text can trigger one too. Inertia groups events for two seconds before starting the check. A new turn can get its first live check even if the previous turn just ended.

With **Manual** or **After turn**, the watcher checks when the main turn starts. It gathers finished tool calls and commands until six have settled or the oldest has waited three cooldowns. In every mode, file changes, plan updates, errors and the end of the turn can trigger checks.

Within a turn, checks wait for the cooldown, 45 seconds by default. Inertia spaces them further apart as the remaining budget shrinks, up to ten cooldowns. **Check now** and the final check bypass this wait. If you choose **Check now** without new work, the watcher sees that nothing new happened. Work and requests that arrive while the watcher is busy wait until it finishes, including when it is answering a message in its own chat.

When a turn in the main chat ends, the watcher makes a final check. With **Changed files** shared, the final check includes the turn's unified diff, shortened to fit the digest size; when the diff isn't available, it lists the changed paths instead. A review of a turn that has already ended includes the same diff. If Inertia couldn't capture the turn's changes at all, the final check says so. If the next turn has already started, for example from a queued message, the final check still reviews the turn that ended, and the next turn is reviewed on its own.

Each check reminds the watcher of up to five of its findings from earlier checks of the same turn, and whether each was sent or dismissed, so it doesn't report them again. When a later check says that an earlier finding is fixed, that card's check line adds **resolved in check *N***, for example **Check 3 · 9:04 PM · resolved in check 5**, and the card moves below the open findings. Inertia withdraws an automatic note that is still waiting for that finding. A note you chose to send stays queued.

Each card and each row in the watcher chat carries the watcher's lifetime check number, **Check *N***. That number counts every check, including **Check now** and reviews of the last turn, so it can be higher than the checks used this turn.

When the watcher has nothing to report, it answers with exactly `SILENT`. The dock groups these quiet checks into one receipt, such as **Checked once · 9:04 PM · nothing to report** or **Checked 3 times · 9:04–9:12 PM · nothing to report**. When the watcher ran read-only commands, the receipt adds them, for example **ran 2 read-only commands · 1 declined**. For a watcher with chat access, it says **ran 2 commands**. Open a receipt to see each check: why it ran, how many events it covered, the commands it ran, how much it sent, such as **24 KiB sent**, and what was shortened or left out. A check that fails or is stopped shows its own line saying why, such as **The check failed.**

Watcher checks don't send desktop notifications, play completion sounds or mark the watcher unread, and the desktop mascot ignores quiet checks.

## Presets

Each preset tells the watcher what to look for. Your own instructions are added to it.

- **Reviewer** looks for mistakes and risks in the work as it happens.
- **Scope guard** checks that the work stays within what the chat asked for.
- **Explainer** describes what the main agent is doing and why.

Every preset tells the watcher to answer `SILENT` when it has nothing to add.

## Send a note to the main chat

A finding appears in the dock as a card. Its first line is the card's title, the rest follows below, and **Check *N* · *time*** says which check found it. The card offers **Send** and **Dismiss**.

- **Send** queues the note for the main chat's next turn. If the main chat is idle and nothing else is queued ahead of it, the note starts its next turn right away.
- When the main chat is running on an agent whose capability manifest supports mid-turn steering (such as Claude Code, Codex, OpenCode, Pi or Cursor SDK), the arrow next to **Send** opens **Queue for next turn** and **Steer now**. **Steer now** delivers the note into the running turn. If the turn ends or the agent refuses the note before it arrives, the note is queued instead, or starts the main chat's next turn when the chat is idle and nothing else waits, and the card says so.
- **Dismiss** removes the card without sending anything.

After **Send**, the card shows its status, such as **Queued · sends after the current turn** or **Sent 9:12 PM · after the turn ended**. When **Steer now** fell back, the status says why, for example **Queued · the turn ended before the note arrived** or **Sent 9:12 PM · the turn ended before the note arrived**. If Inertia can't confirm that a steered note arrived, the card says **Not sent** with the reason. A card can be sent only once.

If a queued note leaves the main chat's queue without being sent—because you removed it there, a newer note from the same watcher superseded it, the note became stale (its watcher detached, its finding was dismissed, or the reviewed turn was rolled back), or a route issue blocked it—the card says **Not sent** with the reason, and you can send or dismiss it again. Sending it again or dismissing it withdraws any blocked copy from the queue. A blocked note never holds back the messages queued after it.

Watcher notes queue in FIFO order alongside your own queued messages (and merge with delegated result deliveries by request time). Watcher notes have their own cap, independent of the main chat's 20-item user and agent queue cap: at most **1 waiting note per watcher** and **5 waiting watcher notes in total** across distinct watchers. A new automatic finding can replace a waiting automatic note. It never replaces one you chose to send. Earlier findings remain in the dock. When 5 watcher notes are already waiting, the new note is refused, its card says **Not sent** with the reason, and you can send it once a slot opens. In the main chat's queue, notes are labelled **From watcher** and follow the main chat's current model selection when they start.

In the main chat, a delivered note follows a **Note from watcher** divider that names the preset and the watcher's agent, and a steered note carries the same tag. The main agent is told that the note comes from the watcher and, for a note sent automatically, that you didn't choose to send it. The note's **From watcher** label says the same when you point at it. A note is never presented as your own words.

### Send findings automatically

Choose how to send findings when you add a watcher. For an existing watcher, open **More watcher actions** in the dock.

- **Manual** (the default) keeps findings in the dock until you send them. Choose **Send manually** to switch back.
- **After turn** queues the latest finding for the main chat. When the chat is idle and the queue is empty, the finding starts the next turn. Watchers that already sent findings automatically keep this behavior. Choose **Send after turn** in the menu.
- **Live** sends feedback into the turn being reviewed while the main agent is working. Choose **Send live feedback** in the menu. A delivered note appears in the main chat as **From watcher**. Its card says **automatically · into the running turn**.

The main chat's agent determines when it can receive a note. Codex, Claude Code, OpenCode, Pi and Cursor SDK can take notes during a running turn. Cursor ACP, Kimi Code, Grok and Antigravity can still use live checks. The dock says **Live · sends after turn** and shows findings right away. The latest one waits in the main chat's queue until the turn ends.

Inertia also queues a note if the main agent is waiting for input, declines it or has moved to another turn. If delivery is uncertain, Inertia shows a failed receipt and leaves the decision to retry with you. It avoids automatically repeating the same unresolved finding in the same turn.

Findings stay in the dock when the main turn failed, was stopped or was itself started by a watcher note. Pausing or switching back to **Manual** stops pending automatic notes from starting a turn. A note you chose to send keeps its place. You can still choose **Send** or **Dismiss**. The same queue limits apply to both automatic modes.

## Access

**Access** decides what the watcher may do.

- **Read-only**, the default, lets the watcher read the chat it watches and the project's files, and nothing else. How strictly Inertia can hold an agent to this depends on the agent; see [Which agents can be watchers](#which-agents-can-be-watchers) and [Read-only guarantees](#read-only-guarantees).
- **Supervised**, **Auto-accept edits** and **Full access** give the watcher chat access: it works like a chat with the mode and access you chose. When its access needs your approval, the approval appears above the message box of the watcher chat and the dock says **Needs your approval**. Its edits and commands are its own, with checkpoints like any chat, and the [changed-files pause](#read-only-guarantees) doesn't apply. You can change its mode, access, reasoning and speed in the watcher chat's composer.

A watcher's findings still reach the main chat only as notes, when you choose **Send** or turn on automatic sending.

## Read-only guarantees

A read-only watcher can read the chat it watches and the project's files. It can't change them. On Claude Code, Codex and OpenCode, Inertia enforces this in several independent layers:

- **Locked mode and access.** A read-only watcher's mode and access can't be changed. You can switch its model only to another agent that can be a watcher.
- **Approvals are declined.** Every approval request is declined automatically, and the watcher chat records what was declined. The watcher never asks you for an approval. A declined command tells the watcher why, so it can try an allowed form instead. A check stops after five declined requests. On Claude Code, Cursor, Kimi Code, Grok and Antigravity, a question from the watcher is declined with the reason and the check continues; on Codex the watcher can't ask questions during a check; elsewhere a question stops the check.
- **Edits are attempts, never changes.** If the watcher asks to edit a file, the request is declined, Inertia records it as an attempt, and the check continues. If the watcher actually starts to edit, create or delete a file, Inertia stops that check. A second attempt during the same turn of the main chat pauses the watcher.
- **Commands stay read-only.** On Claude Code and OpenCode, the watcher runs commands from Inertia's read-only allowlist without asking: read-only Git commands such as `git diff`, `git log`, `git show`, `git status` and `git blame`, and `rg`, `grep`, `cat`, `head`, `tail`, `ls`, `find`, `wc`, `diff`, `stat`, `tree`, `jq` and a few similar tools. Inertia declines, without an approval card, any other command that reaches it and any form of these that could write, follow a file, run another program or read outside the workspace, including redirection, chaining and command substitution; a pipe between allowed commands is fine. Claude Code runs its own read and search tools without asking; its commands go through Inertia's allowlist. See [Commands](#commands). Codex runs its own known-safe read-only commands inside its read-only sandbox, without network access; any other command needs approval and is declined. On OpenCode the watcher can also read, search and list files; every other OpenCode tool, including edits, is turned off. Receipts show how many commands the watcher ran and how many were declined.
- **Changed files pause the watcher.** Before and after each check, Inertia takes a fingerprint of the checkout's Git state. If files changed that no running agent accounts for, and during the check the watcher started an edit or ran a command outside the read-only allowlist, the watcher pauses and a banner lists the changed paths. **Resume…** asks you to confirm: if you edited those files yourself, resume. If the watcher only read, or another agent ran a command, or a terminal, a project script or a Git operation was busy on the checkout at the same time, the check counts as inconclusive: the watcher keeps its finding and keeps going, and the card or receipt names the files that changed during the check. Outside a Git repository the fingerprint is unavailable and the other layers still apply.
- **The watcher's instructions** tell it that it is read-only and which commands it may run.

A read-only watcher's turns create no checkpoints and record no changed files, so nothing in the watcher chat can revert the main chat's work. Taking the fingerprint doesn't write to your repository.

### Commands

A content search across the workspace stays within the files Git and ripgrep normally search: recursive `grep` and `diff`, `rg --hidden`, `rg -u`, the `--no-ignore` options, and `git grep --untracked` or `--no-index` are declined.

Commands that name a `.env`, `*.env` or `*.env.*` file are declined in any letter case, including a pattern file given with `-f`. A search pattern or a wildcard can still match such a file; see the limits below. A path with a wildcard is allowed only when its name ends in a fixed extension other than `.env`, such as `src/*.ts`; `config/*` is declined. A search pattern that only mentions such a name, such as `rg 'process.env.API_URL' src`, is allowed.

Some limits remain. A command can still read any other workspace file it names, including one that Git ignores, and a search with no path or a folder path can still read a `*.env` file that Git or ripgrep doesn't ignore. A symbolic link that leads outside the workspace is declined, but one created between Inertia's check and the command's run isn't noticed. Programs still follow their own configuration, such as Git's external diff or textconv settings, a `RIPGREP_CONFIG_PATH` that OpenCode's shell startup files set again, jq's `~/.jq`, or shell aliases on OpenCode.

On Claude Code and OpenCode, watcher commands run with Git's optional locks off, so `git status` leaves `.git/index` alone. `git diff` can still refresh the index briefly after you change files, so a `git add` or `git commit` running at the same moment in the main chat may report that `index.lock` exists. Running it again works.

## Budgets and cost

Each check is a turn on the watcher's own account and uses that account's quota, not the main chat's. The budgets limit how much it can use:

| Budget | Default | Range |
|---|---|---|
| Checks per turn | 30 | 2 to 100 |
| Cooldown between checks | 45 s | 15 to 600 s |
| Digest size | 24 KiB | 4 to 48 KiB |
| Context reads per check | 4 | 0 to 8 |

- **Checks per turn** counts the checks the watcher starts on its own during one turn of the main chat, including the final check. **Check now** and reviews of the last turn don't use this allowance. When the checks are used up, the watcher pauses and says why, and it still makes its final check when the turn ends. The next turn of the main chat starts with a full allowance and the watcher resumes by itself. **Resume** also refills the checks, whatever the reason for the pause.
- **Digest size** caps the digest, which is what one check sends the watcher about the main chat's work since the previous check. Newer activity is kept in full, older activity is shortened and the oldest is left out, and the check says what was left out.
- **Context reads per check** limits how often the watcher may read more of the main chat on its own during one check. Those reads follow **What the watcher sees**: with a choice turned off, the watcher can't read that part of the chat this way either.

Inertia keeps the newest 500 checks of each watcher; older checks and their transcripts are removed, and their token use still counts.

If the watcher reaches its own account's usage limit, it pauses and says so, and it can resume once its route is ready again. A watcher paused because its route is unavailable likewise resumes only when the route is ready. Neither stops or slows the main chat.

## Which agents can be watchers

Every agent can be a watcher. How a read-only watcher is held to read-only depends on the agent:

| Agent | How it stays read-only | Limits |
|---|---|---|
| **Claude Code**, **OpenCode** | Inertia enforces it: approvals are declined, commands come from a read-only allowlist, and a change to files pauses the watcher. See [Read-only guarantees](#read-only-guarantees). | None beyond those layers. |
| **Codex** | Inertia enforces it: approvals are declined, Codex runs its own known-safe commands inside its read-only sandbox, and a change to files pauses the watcher. See [Read-only guarantees](#read-only-guarantees). | None beyond those layers. |
| **Pi**, **Cursor SDK** | The watcher can read and search files. Shell commands and edits are disabled. | Cursor SDK reviews the context shared in each check. |
| **Cursor ACP**, **Kimi Code**, **Grok**, **Antigravity** | Inertia declines what the agent reports and pauses the watcher if files change. | The agent controls its own reads and commands, and there is no sandbox. |

When you choose a route, the dialog repeats this under **Access** for that agent.

In development builds with Cursor SDK enabled, open the model chooser, choose **Load Cursor SDK models** and pick a model. Packaged builds currently support Cursor through Cursor ACP.

A custom backend can watch too, but it can only review what each check sends: it can't read more of the main chat, and the dock says so.

The main chat can use any agent, and it can [switch provider](chats-and-agents.md#give-the-agent-context) mid-chat. The watcher keeps following.

## Private Connect

On a device paired with [Private Connect](../PRIVATE_CONNECT.md), a watcher is visible when the chat it watches is visible, unless you hide it: choose **Hidden** under **On paired devices** when you add it, or **Hide from paired devices** in the dock's menu. The device shows the watcher as an ordinary chat titled **Watcher · …**. A Collaborate device can prompt the watcher, which keeps the access you gave it. **Send** and **Dismiss** are available only on the desktop.

## Stop, detach and delete

- **Pause** stops new checks and keeps the watcher attached. **Resume** continues.
- **Stop watching…** asks you to confirm, stops any running check and detaches the watcher. It becomes an ordinary chat in the sidebar, and a read-only watcher's mode and access are no longer locked.
- **Archiving the main chat** pauses the watcher and stops a running check, and **Resume** is refused until you unarchive the chat.
- **Archiving the watcher chat** pauses the watcher and stops a running check too, and **Resume** is refused until you unarchive the watcher chat.
- **Deleting the main chat** detaches its watcher. If the main chat owned an isolated worktree, the detached watcher keeps it.
- **Deleting the watcher** removes it. The shared checkout and worktree stay.
- **Removing the project** removes the watcher with the project's other chats.

While the watcher has a turn running, a check or an answer to a message you sent it, the main chat can't be deleted. Wait for that turn to finish, or choose **Stop watching…**, then delete the chat.

After Inertia restarts, watchers continue where they were. If a turn of the main chat ended while Inertia was closed, the watcher makes its final check once.

## Troubleshooting

### Add a watcher is unavailable or refused

- The chat may already have a watcher, be archived, be a watcher itself, or have no project.
- Inertia already has eight active watchers. Stop one first.

### The dialog offers no model

Only ready routes can be chosen. Open **Settings → Agents** and check that an agent is installed and signed in.

### The watcher never reports anything

- Quiet receipts mean the watcher checked and found nothing to report.
- Checks wait for settled events and the cooldown, and come further apart late in a long turn, so streaming text or a run of quick reads doesn't start one. Choose **Check now** to check right away.
- Check whether the watcher is paused; the dock shows why.

### The watcher paused

The dock says why:

- you paused it;
- it used its checks for this turn: it resumes by itself when the next turn starts, or choose **Resume**;
- it reached its account's usage limit: it can resume once its route is ready;
- its route stayed unavailable through three retries, or three checks in a row could not start: check **Settings → Agents**; it can resume once the route is ready;
- it tried to edit a file twice during one turn;
- files changed that no running agent accounts for (see below);
- the main chat was archived: unarchive it, then resume;
- the watcher chat itself was archived: unarchive it, then resume.

### A banner lists changed files

Files in the checkout changed during a check in which the watcher started an edit or ran a command outside the read-only allowlist, and no running agent accounts for them. Look at the listed paths. If you edited them yourself, choose **Resume…** and confirm.

### The dock says Needs your approval

The watcher has chat access, and its access needs your approval for what it is trying to do. Choose **Open chat** and answer the approval in the watcher chat.

### Send doesn't queue the note

The main chat already has five queued watcher notes across watchers. Send or remove one, then send the note again.

### Steer now is missing

**Steer now** appears only while the main chat is running on an agent whose capability manifest declares native mid-turn steering (Claude Code, Codex, OpenCode, Pi or Cursor SDK). Otherwise the note is queued for the next turn.

### A finding wasn't sent automatically

Check the delivery setting in **More watcher actions** and the receipt on the card. Stopped turns, turns started by a watcher note, repeated live findings and a full queue can all leave a finding in the dock. If the receipt says delivery is uncertain, check the main chat before choosing **Send** again.

### A chat can't be deleted

Its watcher has a turn running: a check, or an answer to a message you sent it. Wait for that turn to finish, or choose **Stop watching…** in the dock's menu.

### The watcher isn't on my other device

It is hidden from paired devices, or the chat it watches isn't visible on that device.

### The dock says the watcher sees only what each check sends

The watcher runs on a custom backend. It reviews only what each check sends.
