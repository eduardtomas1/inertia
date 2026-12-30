# Chats and agents

## Give the agent context

- **Attach** images, documents and spreadsheets, and mention project files.
- **Re-attach** a file this chat already sent: in **Open a surface → Attachments**, choose **Re-attach** on it, or open its menu with a right-click, Shift+F10 or the Menu key. It joins your draft as a fresh copy of the stored file, with the same limits as attaching it again, and nothing is uploaded from your computer. If the stored copy was removed, Inertia says so and your draft is unchanged. **All**, **Images**, **Documents** and **Text** filter the gallery.
- **Reference a chat** by typing `@` and part of its title, or `@this` for this chat's earlier messages. The agent gets a size-limited copy taken when you pick the chat, refreshed if that chat was still working and finishes before you send. Select a reference in the composer or on a sent message to see exactly what the agent gets. Inertia asks before it shares a chat from another workspace.
- **Choose** the model, reasoning level, work mode and access mode for each chat, even while an agent is working. The running turn keeps the settings it started with, and your new selection applies to subsequent queued or sent messages. The composer border animates at the selected model’s highest supported reasoning level; reduced motion keeps it still.
- **Switch provider** in a chat that already has messages: choose a model from another provider and keep going in the same chat. The next message starts a new session on that provider with the chat's earlier visible messages and a list of the files its turns changed as context; tool output, file contents, and hidden provider state stay behind, and secrets are redacted only where they match known patterns. The timeline marks the switch with a **Context handoff** divider that names both providers and how many earlier messages were carried, or left behind when they did not fit. Start a goal only after that first message.
- **See the shortcuts** in the empty composer: *Ask anything. @ files, $ skills, / commands* in a new chat and *Follow up. @ files, $ skills, / commands* once it has messages. *$ skills* appears only when the chat's agent supports skills.
- **Invoke a skill** by typing `$` and part of its name. Use ↑/↓ to choose, Tab or Enter to insert, and Escape to dismiss. You can edit a skill token anywhere in your draft.
- **What the agent can read from Inertia.** Besides its own tools, an agent with Inertia host tools can read snapshots of what you see in the surfaces: the Git status and the diff of its own turns, the Plan and Goal, the project's Tasks, and the configured Run actions. These reads change nothing and never ask for approval. A chat that delegated work to child chats can also read those children's turns and wait briefly for them, without a chooser card; any other chat still needs your approval.
- **Type `/` for chat commands:** `/goal` views or sets the chat's goal, `/plan` and `/build` switch the work mode, `/resume` resumes a provider chat from this folder in a terminal, and `/compact` compacts the provider context, with an optional instruction after it. See [Keyboard shortcuts](keyboard-shortcuts.md#composer). In Claude, Cursor, Kimi Code, Grok and Antigravity chats the menu also lists the provider's own commands with their argument hints; pick one to fill it in, or press Enter on an exact match to send it. A provider command is sent on its own, without attached files or context.
- **Stop** a working agent with the button that replaces Send while it works (**Stop agent**).
- **See what needs you** in the pill just above the message box. It shows one thing at a time: a problem with the connection, an approval, a secret the agent asks for, a question, a problem with your message, a usage limit, *Working* with the elapsed time, or other news such as an update. Select the pill to open it into a panel with the detail and the actions, and press Esc to close it. When several things wait, the pill shows a count such as *1/2* with arrows to step through them; the one you step to stays until something more urgent arrives. A request always comes before an error, and the error returns once you answer. While the agent works, news that asks nothing of you waits behind *Working*. A request that has just appeared takes your answer after a short moment, so a double click cannot answer the next one; you can type in its field at once. Approvals, questions and secrets open by themselves without taking the keyboard from what you are typing, and the turn keeps a row that points to them. An approval shows the access and network it asks for before you choose; **More decisions** (…) holds the wider approvals and **Cancel turn**. Once you answer, the keyboard returns to the message box. While a question waits, the message box reads *Answer the question above · Enter sends a message*: what you type there goes to the agent as a follow-up and does not answer the question.
- **Follow up** while an agent is working: send a message right away or queue it for the next turn. The composer shows *Enter sends · Tab queues* while this is possible. If the turn ends or the agent refuses the message before it arrives, the message is queued for the next turn instead. Harnesses that cannot take a message mid-turn show *Enter stops and sends · Tab queues*, and **Stop and send** stops the agent and places your message first for the next turn, even when other messages are already queued.
- **Keep queued work moving.** Up to 20 queued messages, including images and documents, are saved by the local service and continue after a successful turn even when another chat is open. They survive an app restart, and each queued message runs with its own model selection and the chat's current access and work mode when it starts. You can **Edit** a queued message in place inside the composer without losing your unrelated draft or mentions (clear the text and attachments to **Discard** it). A stopped, failed, usage-limited or restarted turn pauses the queue with a **Queue paused** banner; press **Resume queue** (or **Enter** on an empty composer when no approval or question is pending) to resume. Older browser-local drafts appear under **Saved from an earlier version** so you can explicitly **Move to queue** or **Discard** them.
- **Capture a window.** Turn on [Snapshots](../SNAPSHOTS_AND_COMPACTION.md) in **Settings → Devices & integrations → Snapshots** to attach a screenshot of the foreground window with its accessibility context.
- **Compact long chats** with `/compact`. A successful compaction leaves a receipt in the timeline with the provider-reported context counts.

### Compact on return

Every turn of a chat re-reads its whole history. While the provider's prompt cache is warm, that history is cheap to resend; once the cache expires, the next turn pays for all of it again, and every step after it keeps re-reading it. On a subscription that comes out of your usage limits; on an API key it is billed. When you come back to a chat of 200K tokens or more whose cache has expired, the composer's send button reads **Compact and send**. Point at it to see *Summarize ‹N› tokens of history, then send*.

- **Compact and send** summarizes the history first, then sends your message on the shorter chat. Enter follows the button, so it does the same. The pill above the message box shows *Compacting before sending…* with the time it has taken while it runs, the timeline gains its *Compacted on return* line once it is done, and your draft stays in the composer until the message is sent.
- Compacting is itself a model call, and the summary keeps less detail than the full chat; choose **Full history** when you need exact earlier details. Press **Full history** beside the button and it reads **Send**: this message goes with the whole history. The next message offers compaction again.
- If compacting fails, nothing is sent. Your draft stays, the pill above the message box shows why, and you can choose **Send without compacting** or **Try again**.
- The timeline marks it with one line, such as *Compacted on return · 252K → 18.3K tokens*, without a `/compact` message.
- It applies to Claude Code signed in with a Claude subscription, whose cache lasts an hour; to Claude Code signed in for API billing, which uses Claude Code's 5-minute default unless Claude reports a longer one; to Claude on an Anthropic API key, whose cache lasts 5 minutes or 1 hour (see [Prompt cache](getting-started.md#prompt-cache)); and to Codex on an OpenAI API key. When Claude reports the length of the cache it wrote, Inertia uses that. Inertia assumes about 30 minutes for OpenAI keys; OpenAI does not publish a fixed lifetime.
- Codex on a ChatGPT account, custom backends, Kimi, watcher chats and Duo judge chats are never offered it, nor is a chat whose last turn stopped on a usage limit, a billing or sign-in problem, or a rate limit. Queued messages and limit-reset resumes are sent as they are. A message from Private Connect is sent as it is too, and one that arrives while the chat is compacting is refused until compacting ends.
- The usage meter shows *Prompt cache warm, expires in ‹N› min* or *Prompt cache expired ‹N› min ago* for these chats, with *about* before the time when Inertia assumes the lifetime.
- **Settings → Chats → Context → Compact large chats** chooses when: **When you return** (the default), **Before the cache expires** or **Never**.

### Compact before the cache expires

With **Compact large chats** set to **Before the cache expires**, Inertia compacts an idle Claude chat of 200K tokens or more about two minutes before its one-hour cache runs out, while the history can still be read from the cache. You come back to a short chat and the first message costs a fraction of re-reading the whole history.

- It applies only to Claude chats whose cache lasts an hour: a Claude subscription, or a 1-hour Prompt cache on an Anthropic API key. A five-minute cache expires too soon after each reply for this to help.
- It runs the same compaction as `/compact`, under the same chat lock, and only when the chat is idle: no turn, queued message, workspace operation or other compaction. Settled chats are left alone, and a compacted chat keeps its place in the sidebar. A chat you start using in that moment waits for the compaction to finish.
- The timeline marks it with one line, such as *Compacted while idle · 412K → 21.4K tokens*.
- Inertia checks once a minute while it is open. If it was closed, or the compaction fails, the chat falls back to **Compact and send** when you return.
- A chat you never come back to was compacted for nothing; that costs one cached read of its history plus the summary.

### Automatic compaction

Claude Code also compacts a chat on its own when it nears a size. By default that is about 967K tokens on a model with a 1M-token context, so a long chat re-reads up to that much on every step. **Settings → Chats → Context → Auto-compact Claude chats after** sets the size: **200K**, **300K**, **400K** (the default) or **600K tokens**, or **Claude Code default**. Claude Code compacts about 33K tokens before the size you choose, and a size at or above the model's context changes nothing.

Codex does the same at about 95% of the model's context. **Auto-compact Codex chats after** sets **200K**, **300K** (the default) or **400K tokens**, or **Codex default**. Inertia sends it from a chat's second turn on, once Codex has reported that model's context, and never above 90% of it: a 258K-token model compacts at about 233K. It applies to Codex signed in with ChatGPT and to an OpenAI API key, not to custom backends.

## Local dictation

Dictation works on macOS and Linux on both x64 and ARM64. On Windows, it requires the x64 build.

1. Click the microphone in a desktop chat or press **Ctrl+Shift+D** (**Cmd+Shift+D** on macOS) in the message box. On first use, Inertia downloads Whisper Base (85 MB) and verifies the file. You can cancel with **Esc**. To choose another model first, right-click the microphone.
2. Once the model is ready, click the microphone again and allow microphone access. Future clicks start recording directly. The timer and sound level show when Inertia is listening.
3. Select **Finish**, press the shortcut again, or press **Enter** to transcribe. **Esc** discards the recording. Recording stops automatically at five minutes.
4. Review the draft, then send it. Speech replaces the text you selected or goes at the cursor. If you type while dictating, Inertia appends the transcript to preserve your edits.

Audio stays in memory on your computer. Dictation works offline after the download and needs no API key. The resulting text follows the same draft and sending rules as text you type.

Right-click the microphone or open **Settings → Devices & integrations → Voice** to change models, choose a Whisper language or remove a download. Whisper defaults to automatic language detection. If access is denied, check the microphone permissions for Inertia in your operating system.

| Model | Download | Best for |
|---|---:|---|
| [Whisper Base](https://huggingface.co/handy-computer/whisper-base-gguf) | 85 MB | Starting with a small download, 99 languages |
| [Whisper Small](https://huggingface.co/handy-computer/whisper-small-gguf) | 270 MB | Higher accuracy across the same languages |
| [Parakeet v3](https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v3-gguf) | 740 MB | Fast transcription in 25 European languages with automatic detection |

Inertia uses [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) and Handy's Q8 GGUF conversions of [OpenAI Whisper](https://github.com/openai/whisper) and [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The engine supports x64 and ARM64 on macOS and Linux. On Windows use the x64 build with the [Visual C++ x64 runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe) version 14.40 or newer.

## Follow the work

- A finished turn shows its answer and folds the work behind one row, **Worked for 3m 2s** or **Stopped after 12s**. Open it to see the steps in the order they ran, with each block's time on hover. Approvals, questions, failures, changed files and called custom agents stay outside the fold, and each turn keeps your choice while the window is open.
- Tool calls are summed up as a sentence, such as *Ran 3 commands, edited 2 files and 4 other actions*. A turn's subagents share one row with their provider marks, a count and their state; open it for one line per agent, and choose a line to open that agent in **Background tasks**.
- Repository paths in an answer, such as `src/app.ts:42`, are chips: choose one to open the file in **Files** at that line. Paths outside the project, in code blocks or in links stay plain text.
- The sidebar lists your chats by what they need: **Needs you**, then **Idle**, then **Working**, each with a count. A row has the chat's title and age on its first line and its project on the second. A dot before the title marks a chat that waits on you, has finished unread or is working, and a chat that waits on you shows the command to approve, the secret it asks for or the question in place of the project. **Snoozed** and **Settled** chats are folded at the end of the list, and **Search** in the sidebar header opens the search field.
- The **Plan** and **Goal** panels show the plan and objective that the provider reports. Inertia doesn't invent a goal from the chat text. A local goal, which you set for a provider without native goals, is shown to the agent on each turn as a short line with its objective and status, as context rather than as an instruction. When the provider reports no plan, a list in a Plan-mode reply appears in the Plan panel: while the reply runs, its first step shows as in progress; once it finishes, the list is labeled **Derived from the reply** and no step is marked done. Lists in Build-mode replies never appear in the Plan panel, running or finished.
- **Implement** switches the chat to Build mode and sends the plan itself, not a pointer to an earlier reply, so the request still makes sense after compaction or a provider switch. A plan read from a reply keeps its **Derived from the reply** label in the message. Plan text over 16 KiB is cut at a line and the message says it was trimmed. **Implement in a new chat** opens a new chat in the same checkout, the chat's worktree when it has one, with that message waiting in the message box for you to review and send.
- The **Browser** panel shows the local pages the agent works on. Its **Viewport** menu chooses **Fit**, which follows the panel's size, or a fixed **Desktop**, **Tablet** or **Mobile** size that is scaled down when the panel is smaller; the agent can change the same setting.
- **Daily work** in the sidebar summarizes processed tokens, agent runtime and conversations.
- When an agent delegates work, the tool row that started it shows the task instead: what it is doing, which agent runs it, its model, its state and how long it has run, with the step it is on now. Open **Steps** for its most recent tool calls and **Result** for what it returned. A model marked *(requested)* is what the parent asked for; Inertia shows the model the agent actually used once the provider reports it. Commands an agent runs in the background appear the same way with their command, as *Running in background*, *Finished*, *Failed* or *Stopped*.
- The **Background tasks** panel lists delegated agents and background commands for the whole chat, titled by what they do, with the agent's role on the line below. **Stop** ends one Claude task or background command, even one Claude has only just started, and **Move to background** lets a Claude agent that the parent is waiting on keep working while the parent continues. Codex child agents show their recent steps here and under the turn; Cursor reports only finished tasks, and Kimi Code and Antigravity report none.
- After two prompts, the index along the left edge shows where you are in the chat. Hover over a mark to preview the request and its answer, then click to jump. In a narrow chat, move to the left edge to reveal the index. With the index focused, use ↑, ↓, Home or End to preview, Enter to jump and Esc to dismiss.
- Switching between chats in the same window preserves your reading position. **Jump to latest** resumes following new content. This navigation memory lasts while the window remains open.

If a Claude provider update requires a fresh native session, Inertia supplies a bounded excerpt of this chat’s recent visible messages as historical reference. The execution context records any truncation. Recovery is omitted if it cannot fit alongside your selected context within the turn limits. Hidden provider state, attachment contents and tool output are not recovered; compatible native sessions continue normally.

## Visual replies

An agent can answer with a page as well as text: a chart, a table, a diagram or an interface mockup. Ask for it in plain words, for example *“Chart the test durations by package and explain the slowest ones.”* The page appears in the chat above the agent’s written reply for that turn and follows your light or dark mode and color theme.

- Point at the page and choose **Open full size** (or Tab to the button) to view it in a larger dialog. Escape closes it.
- HTTPS links in the page open in your default browser when you click them.
- The page runs in a sandbox. It cannot fetch from the network, load remote content, or reach your files, the project or the rest of Inertia, so everything it shows must be inside the page itself. A script in the page can still open a WebRTC connection through a relay server over TCP.
- Private Connect clients, chats you share as context, and another model continuing the chat see only a one-line *[page: title]* note in its place, so the agent’s reply also says in one sentence what the page shows.

## Messages during a turn

An agent can show you something in full while it is still working: a draft to review, a code block, or what a question it is about to ask refers to. Some models shorten what they write between tool calls, so the agent sends that text with a tool instead, and it appears exactly as written.

- The message sits where the agent sent it, among its other updates and tool calls, marked *Sent mid-turn*, and stays in view when the finished turn folds its work.
- It is not the agent’s reply: the turn’s answer still comes last, and a turn that ends after a message but without an answer shows that it ended without one.
- Copy it, or make a task from it, from its right-click menu. Message search finds it, and Private Connect, chats you share as context, and another model continuing the chat see its text.

## Custom agents

A custom agent is a named agent you keep, with its own instructions, optional skills, an icon or character and an accent. Make one in **Settings → Custom agents**, or start from one of the nine presets, and reorder, duplicate, export or import them there. An imported agent whose name is already taken is renamed, and Inertia tells you.

Type `/calling` in the message box and choose an agent: it shows on the message box, and the next message you send goes to it. Claude, Codex, OpenCode and Cursor hand the request to a subagent with the agent's instructions; Kimi Code, Antigravity and Grok follow them in the chat itself. The transcript shows the called agent beside the answer with its character, what it is doing, its status and time, and its report when it finishes.

## Secrets an agent asks for

When an agent needs a credential, such as an API token for a test environment, it can ask for it in a private field above the message box instead of asking you to paste it. Choose the field, type the value and choose **Save securely**, or **Decline**. What you have typed stays in the field while you look at something else that is waiting in the same chat.

- The value must be at least 8 characters. It never enters the chat, its history, Inertia's database or the logs. The agent receives only the path of a file it can read, private to your user account, for up to 24 hours. On Windows the file stays in your user profile even when Inertia's data folder is elsewhere.
- The value and its common encodings are replaced with *[redacted]* in anything the agent prints back.
- With a system keychain, the secret is kept there too and survives a restart; otherwise it lasts until Inertia quits. **Settings → Data → Agent secrets** lists active secrets, and **Revoke** there or on the card deletes them.
- You can answer from the chat's own window. Elsewhere the pill offers **View request**, which goes to the request in the conversation. The agent waits up to ten minutes (four and a half on Cursor and Kimi Code); providers without Inertia's tools are told never to ask you for a secret in the chat.

## Etendo and Openbravo builds

In a project that is an Etendo or Openbravo environment, the run settings under the message box show who runs the ERP's database update, compile, build and deploy actions (`update.database`, `smartbuild`, `compile.complete.deploy`, `export.database`, `install` and similar, through `./gradlew`, `gradlew.bat` or `ant`):

- **Tell me what to run** (the default): the agent leaves these actions to you. When its changes need one, it finishes the rest of the work and tells you which command to run, from which folder, and why.
- **Agent runs ERP builds**: the agent runs them itself when its changes need them and reports the result.

Inertia recognizes an environment from its `config/Openbravo.properties` (or its template), an Etendo Gradle plugin in `build.gradle`, the Openbravo Ant `build.xml`, or a module's `src-db/database/sourcedata/AD_MODULE.xml`, read only inside the project folder. A project opened at the environment's `modules` (or `modules_core`) folder is recognized by the module descriptor of one of its first module folders. A project opened at any other folder below the environment root, such as `src`, a single source folder or a subfolder of a worktree, shows no control and gets no instruction, because recognizing it would mean reading folders outside the project; add the environment root as the project instead. The choice is saved per chat, applies from the next message, and is kept by forks; a subagent follows the chat that started it until you choose for the subagent itself. Once you choose, the choice applies even if those files later move.

With **Tell me what to run**, every provider is told the rule. Where Inertia sees a shell command before it runs, it also refuses a matching one and tells the agent to report the action to you instead:

| Provider | Supervised or Auto-accept edits | Full access |
|---|---|---|
| Claude Code | Refused | Refused |
| Cursor and Kimi Code | Refused | Refused |
| Codex, OpenCode, Grok and Antigravity | Refused | Instruction only |
| Cursor with the Cursor SDK | No shell commands | Instruction only |
| Pi | Instruction only | Instruction only |

"Instruction only" means the provider runs commands without asking Inertia, so the choice relies on the agent following the instruction; the control's menu says so for the chat's current provider and access. Refusal recognizes the command line the provider asks to run, including wrappers such as `sudo`, `bash -c`, `cmd /c`, PowerShell and `docker exec`, launchers such as `watch`, `flock` and `tmux`, and a script piped into a shell. It cannot recognize a command that is only put together when it runs: one driven by variables or loops (`T=smartbuild; ant $T`), `xargs ant`, a `make` or `npm` script that calls the build, a subprocess started from `python -c`, or a script the agent writes and then runs. That is why the agent is always told the rule as well. A command your own provider settings already allow (an allow list in the provider's configuration) runs without asking Inertia, except on Claude Code.

## Keep work organized

Right-click a chat in the sidebar, or focus it and press Shift+F10 or the Menu key, to open its actions:

- **Pin** or **unpin** it.
- **Snooze** it for one or three hours, until this evening, tomorrow or next week.
- **Settle** finished work, or **reopen** it. Settling a snoozed chat ends its snooze, and **Undo** brings the snooze back.
- **Rename** it, **regenerate the title** from the latest message, or **mark it unread**.
- **Copy** its path or thread ID.
- **Archive** it with **Archive thread**.
- **Open it in a new window** or **add it to split view**. See [Working side by side](working-side-by-side.md).

## Select several chats

Select chats in the sidebar to act on them together. ⌘-click a chat on macOS, or Ctrl-click it on Windows and Linux, to add it to the selection or take it out. Shift-click takes every chat between the last one you picked and this one, in the order shown. With the keyboard, press Shift+Space on a chat to select it, and Shift+↑ or Shift+↓ to take in the chats above or below it.

Right-click any selected chat, or press Shift+F10 or the Menu key on it, for actions on the whole selection: **Pin**, **Settle**, **Reopen**, **Snooze**, **Add to group** and **Remove from group**. Each says how many chats it changes, such as **Settle 4 chats**. A chat that is working or waiting for you is not settled or snoozed, so that number can be lower than the number selected. An action changes all of its chats or none of them, and one **Undo** (⌘Z, or Ctrl+Z on Windows and Linux) puts them all back.

Drag any selected chat to move the whole selection into a group, within it, or out of it. When one of the chats cannot be moved, such as a watcher or a snoozed or settled chat, the row you drag says so and nothing moves.

Choose a chat without a key held, or press Escape, to clear the selection. Chats that leave the list leave the selection, and changing the profile or project clears it.

## Chat groups

A group keeps related chats together in the sidebar under one heading. The heading shows the group's name and how many chats it holds; choose it to fold the group away or open it again. A folded group still shows a dot when one of its chats needs you, failed, has something unread or is working, in that order. Searching the sidebar finds chats by their group's name too, and opens the groups it finds; folding one then lasts for that search.

A chat belongs to one group at a time. A group can keep a local brief and ends when its last chat leaves.

**Where a group is listed.** A group's open chats stay together: the group sits in **Needs you** while one of them needs you and in **Idle** otherwise, also while one of them is working. The number beside **Needs you** counts only the chats that need you, not the others listed with them. Its snoozed and settled chats are listed under the same heading in **Snoozed** and **Settled**. In **Idle** and **Settled** a group counts as one entry, so **Show more** brings in a whole group and never part of one.

**Create a group.** Right-click a chat, choose **Add to group** and then **New group**. The group is named after the chat and its name opens for editing: type a name and press Enter, or press Escape to keep it. Wherever you start it from, the sidebar shows the new group: it unfolds the section, clears a search, and shows all projects when the current profile does not hold the chat.

**Add, move and remove chats.**

- Right-click a chat and choose **Add to group**, or **Move to group** when it is already in one, then the group. **Remove from group** takes it out.
- Drag a chat onto a group. The other chats move apart to show where it will land; release it there. Drop it on a folded group's heading to add it at the end. Drag a chat out of its group, among the chats outside it, to remove it. Press Escape to cancel a drag.
- The chat's actions menu in the chat header and **Search everything** (⌘K, Ctrl+K elsewhere) offer the same choices for the chat you have open. **Search everything** also lists the actions for its whole group, such as **Rename group**, **Snooze group** and **Wake group**.

After each of these the sidebar offers **Undo** for a few seconds (⌘Z, or Ctrl+Z on Windows and Linux). It puts the chat back in its place in the group it came from. When the chat was the last one in its group, the group returns with its name.

A watcher stays with the chat it watches and cannot be put in a group. After **Stop watching** it is an ordinary chat and can join one.

A group marked **Snoozed** in the list is asleep: a chat you add to it is snoozed with it, until the group's latest wake time. The sidebar says so, and **Undo** puts the chat back where it was, awake.

**Reorder chats.** Drag a chat up or down inside its group. With the keyboard, focus the chat and press Alt+↑ or Alt+↓ (⌥↑ or ⌥↓ on macOS), or choose **Move up in group** or **Move down in group** from its menu.

**Act on the whole group.** Open the group's menu with the **⋯** button on its heading, by right-clicking the heading, or by focusing it and pressing Shift+F10 or the Menu key:

- **New chat in group** starts a chat that joins the group. When the group's chats come from several projects, choose which one; chats that belong to no project are listed as **Chat folder**.
- **Group brief…** opens the group's notes, decisions and chat assignments. See [Share a group brief](#share-a-group-brief).
- **Pin group** or **Unpin group**, **Settle group**, **Reopen group** and **Snooze group** act on every chat in the group, including chats listed in another section or hidden by the current profile or project. Archived chats are left as they are, and a chat that is working or waiting for you is not settled or snoozed.
- **Rename group** changes the name for every chat in it. Giving a group that lists a single chat the name of another open group moves that chat into the other group, and the group's archived chats go with it; the sidebar then says which group it joined. Otherwise two groups can share a name. **Undo** gives the group its old name back, and takes joined groups apart again.
- **Ungroup chats** takes every chat out, archived ones included, and ends the group. The chats themselves are not changed.

After **Settle group**, **Reopen group**, **Snooze group**, **Pin group**, **Unpin group** or **Ungroup chats**, the sidebar offers **Undo** for a few seconds (⌘Z, or Ctrl+Z on Windows and Linux). One undo reverses the action for the whole group: unread marks and snoozes come back after **Settle group**, and **Ungroup chats** is undone with the same order and the archived chats. A chat that has since been deleted or put in another group is left as it is.

**When a group is only partly listed.** A profile, a project filter or a search lists only the matching chats of a group, and its snoozed and settled chats are listed in their own sections. The heading then counts both, such as **2 of 5**, without archived chats, and the group's menu says how many chats its actions apply to. Moving a chat up or down steps over the chats listed with it.

**What agents do.** Inertia never groups chats on its own. An agent with Inertia's tools can start a group, put a chat into one, or take a chat out, when its work calls for it. A chat an agent starts from a chat that is in a group joins that group, and so does a fork of a grouped chat; started from a chat without a group, the new chat has none either. A chat you take out of a group stays out.

### Share a group brief

Open **⋯** on a group heading and choose **Group brief…**. Write the goal in **Brief** and record agreements under **Decisions**. Choose **Edit** beside a chat to set its owner, branch or GitHub pull request. **From chat** shows a branch suggestion. Choose **Use … from chat** to save that branch with the assignment. Paste a link like `https://github.com/owner/repo/pull/42`. Choose **Save changes**. Clearing a field and saving removes its value.

The brief is local to the group. It covers its unarchived chats, including chats hidden by a project filter or profile. Inertia never fills it from messages or sends it to a chat automatically.

1. Choose **Use in a chat…** and select a destination in the group. Dock a detached chat first.
2. Select the brief, decisions or individual assignment details to include. Check the preview, especially when the group spans projects. Changing the destination clears the selection.
3. Check the destination project and account, confirm, then choose **Add to draft**. Inertia appends the preview to the existing draft. You can edit or remove it before sending.

If the group, account or saved brief changes while you edit, use **Copy mine** to keep your edits and **Reload** to get the latest version. A rename keeps the brief. Moving a chat removes its assignment from the old group. Ungrouping or joining another group ends the old brief. **Undo** can recover it during the sidebar's undo period if the original chats and group are still unchanged.

## Profiles

A profile is a named set of projects with its own colour. Use one to see only the work that belongs together: the sidebar lists the chats in the profile's projects, its sections count only that work, and Tasks and Schedules follow the same scope.

Profiles live in a row of round buttons at the bottom of the sidebar, once you have a project. The first button shows **All projects**; each profile follows with its initial; **New profile** is last, and stays in view when the row is long enough to scroll.

- **Switch** by choosing a profile. On macOS you can also swipe sideways on the sidebar with two fingers. For the keys, see [Keyboard shortcuts](keyboard-shortcuts.md#sidebar).
- **Create** one with **New profile**. It opens ready to edit.
- **Edit** a profile by double-clicking or right-clicking it, or by focusing it and pressing F2, Shift+F10 or the Menu key. Give it a name and a colour, tick the projects it shows, and tick **Chats without a project** to include those too. **Move left** and **Move right** change its place in the row. Each change is saved as you make it, and a name you are still typing is saved when the editor closes; press Escape to close it and leave the name as it was.
- **Delete** removes the profile without touching its projects or chats. It asks first while **Confirm destructive actions** is on in Settings, Chats.
- A project can be in several profiles, or in none. A project you add while a profile is showing joins that profile. Removing a project takes it out of every profile.

A small dot on a profile you are not looking at tells you what matters most among its chats: one needs you, one failed, one has finished unread, or one is working, in that order. Hover the profile for how many of each.

A new chat starts in the profile you are looking at, from **New chat**, its shortcut or search: in the open chat's project when the profile has it, otherwise in the profile's first project. A profile with no projects asks which one to use. When a search in the sidebar also finds chats outside the profile, it says so; choose **Search all projects** to see them.

A chat group lists only its chats from the profile's projects, and its heading says how many of the group's chats that is. See [Chat groups](#chat-groups).

The chat you have open stays open when you switch. Opening a chat from outside the current profile, for example from search, shows all projects again. When you archive or delete the open chat and Inertia moves to another one, the profile stays as it is. Choosing one project from the project list at the top of the sidebar shows only that project, and adds a temporary button for it to the row; **New profile** then starts a profile with that project.

Profiles are saved with your projects, and Inertia opens on the one you were last showing. A chat opened in its own window has no sidebar and does not change the profile.

## Right-click menus

Right-click inside Inertia, or focus an item and press Shift+F10 or the Menu key, for the actions that fit where you are:

- **Messages:** **Copy** when text is selected, **Copy message** as plain text, and **Copy as Markdown** for agent answers.
- **Code blocks:** **Copy code**.
- **File links in answers, files in Files and changed files in Changes:** **Open**, **Reveal in Finder** (File Explorer on Windows, your file manager on Linux), **Copy path** and **Copy relative path**. Folders leave out **Open**.
- **Web links:** **Copy link address** and **Open link**. Images offer **Copy image**.
- **Text fields:** the usual editing actions, with up to five spelling suggestions for a misspelled word.
- **Terminal:** **Copy** the selection, **Paste**, **Select all** and **Clear**. On Windows, Ctrl+V also pastes into the terminal; on Linux, Ctrl+V still reaches terminal programs, so paste with Ctrl+Shift+V.
- **Browser pane:** the page's editing actions, **Copy link address**, **Back**, **Forward** and **Reload**. Pages that show their own menu keep it. A right-click the agent sends opens nothing, and **Back**, **Forward** and **Reload** are unavailable while an agent Browser command runs.

## Find anything

Press ⌘K (Ctrl+K elsewhere) to find commands, projects, chats and saved messages. Type at least two characters to search your messages and final agent answers across unarchived chats, then open a result to jump to its turn, including in a separate chat window. Search matches literal phrases, ignores case and shows up to 20 of the newest matches.

## Optional desktop mascot

In **Settings → Notifications → Desktop mascot**, choose a character and turn on **Show mascot**. **Classic** is the default. The nine 3D characters are **Orbit**, **Sprout**, **Ember**, **Pip**, **Button**, **Inky**, **Wisp**, **Byte** and **Comet**. Select **Custom** to return to an imported character.

Use **Preview** to compare poses without changing the live status. The 3D characters show a question mark for input, a shield for approval, a warning triangle when work fails or stops unexpectedly, and a check mark when it finishes.

The bubble shows the chat that needs you most and up to five other active or unread chats. Click the bubble or a row to open that chat. Choose **Auto** to pin a chat, then **Pinned → Most urgent chat** to return to automatic selection.

For screen sharing, turn on **Status only** in Settings or the mascot’s right-click menu. The mascot follows the most urgent chat and shows a single line without names, messages or other chat previews. Clicking it still opens the full chat in Inertia. Turn the option off to return to your previous pin if that chat is still available.

Drag the character to move it. Right-click to pause the animation or hide the mascot. To bring it back, choose **Unhide** in Settings, **Show mascot** in the Window menu or macOS Dock menu, or restart Inertia.

## Notifications

Desktop notifications tell you when a chat finishes, fails or needs your approval or answer, without prompt or response text. In **Settings → Notifications**, **Only when Inertia is in the background** skips them while any Inertia window is focused; completion sounds are not affected.
