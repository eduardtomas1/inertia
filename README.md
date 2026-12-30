<p align="center">
  <img src="resources/icon.png" width="80" alt="Inertia logo" />
</p>

<h1 align="center">Inertia</h1>

<p align="center">
  <strong>Every coding agent, one calm desktop.</strong><br />
  Run Codex, Claude, Cursor, Grok, Kimi Code, OpenCode, Antigravity and Pi side by side,<br />
  next to your projects, Git review and terminals, in a workspace that stays on your computer.
</p>

<p align="center">
  <a href="https://github.com/eduardtomas1/inertia/releases/latest"><strong>Download the latest release</strong></a>
  &nbsp;·&nbsp; <a href="docs/INSTALLING.md">Installation guide</a>
  &nbsp;·&nbsp; <a href="docs/user/README.md">User guide</a>
  &nbsp;·&nbsp; <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">macOS · Windows · Linux &nbsp;·&nbsp; Intel and ARM64 &nbsp;·&nbsp; Apache 2.0</p>

<img src="docs/screenshots/inertia-dark.png" alt="Inertia in dark mode: the project sidebar, a finished agent turn with its changed files, and the composer" />

Inertia is a desktop app for working with coding agents. Each chat belongs to a project, runs on an account you already have, and sits beside the files, diffs and terminals it is changing. Open several chats at once, hand them tasks, and review every change before it leaves your machine.

## Start in a minute

1. **Install** the build for your platform from the [latest release](https://github.com/eduardtomas1/inertia/releases/latest).
2. **Add a project.** Open a local folder or clone a repository from an HTTPS or SSH Git URL.
3. **Connect an agent** in **Settings → Agents**, then choose **New chat** and describe the task. To spend API credits instead of a subscription, add an Anthropic or OpenAI key under [Accounts and API keys](docs/user/getting-started.md#accounts-and-api-keys) and pick that route in the model chooser.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/inertia-add-project.png" alt="The Add project dialog with Local folder and Clone repository" /></td>
    <td width="50%"><img src="docs/screenshots/inertia-project-picker.png" alt="Finding a project by name or folder path from the sidebar" /></td>
  </tr>
</table>

## What’s new in 0.0.98

Give a [chat group a shared brief](docs/user/chats-and-agents.md#share-a-group-brief), ask a [watcher](docs/user/watcher.md#send-findings-automatically) to flag mistakes while an agent works, or [review one diff with a team](docs/user/review-and-ship.md#review-with-a-team). [Follow a pull request](docs/user/review-and-ship.md#pull-requests) from a chat to see new blockers there.

The update tour also includes the changes from 0.0.97. To reopen it, press **Cmd+K** on macOS or **Ctrl+K** on Windows and Linux, then search for **What’s new**.

<img src="docs/screenshots/inertia-whats-new.png" alt="The What’s new window with links to eight features in 0.0.98 and six from 0.0.97" />

## Built for the coding loop

- **[Dictate a draft](docs/user/chats-and-agents.md#local-dictation).** Click the microphone to download a speech model once. Dictate offline, edit the text and send when you're ready. On Windows, dictation requires the x64 build.
- **Give the agent context.** Attach images, PDFs, text, Markdown, CSV, JSON and spreadsheets. Type `@` to reference a project file or another chat, `$` to insert a provider skill, and `/` for Inertia's commands and the provider's own.
- **Decide how it works.** Choose the model, reasoning level, response speed, work mode and access from the composer. `/plan` and `/build` switch modes; in Plan mode the agent proposes steps before touching anything.
- **Keep follow-ups moving.** While an agent works, Enter sends a follow-up and Tab queues it for the next turn.
- **Switch providers without losing the chat.** Pick another provider and the next message continues with the earlier messages as context. The timeline marks the switch with a **Context handoff** divider.
- **Call your own agents.** Save named agents with their own instructions, skills and character in **Settings → Custom agents**, start from nine presets, and type `/calling` to hand the next message to one. The transcript shows it working beside the answer.
- **Work in AutoCAD and SketchUp.** Turn on **Agent CAD tools** for a project and the agent can read the drawing or model you have open, preview a change, and apply it as one Undo step. See [AutoCAD and SketchUp](docs/user/cad.md).
- **Use the desktop.** Turn on [Computer use](docs/user/computer-use.md) for a project on Windows or macOS. An agent can switch apps, use the mouse and keyboard and verify what changed on screen.
- **Get visual answers.** An agent can reply with a chart, table, diagram or mockup rendered in the chat, themed like the app and sandboxed from the network and your files. See [Visual replies](docs/user/chats-and-agents.md#visual-replies).
- **Spend less on long chats.** Return to a chat of 200K tokens or more on a Claude subscription, an Anthropic key or an OpenAI key after its prompt cache has expired and the send button reads **Compact and send**. Claude chats compact on their own at 400K tokens instead of near 1M, and can compact while idle before their cache expires; Codex chats compact at 300K. See [Compact on return](docs/user/chats-and-agents.md#compact-on-return).
- **Keep ERP builds in your hands.** In an Etendo or Openbravo project, choose per chat whether the agent runs `update.database`, `smartbuild` and deploy actions or tells you what to run. See [Etendo and Openbravo builds](docs/user/chats-and-agents.md#etendo-and-openbravo-builds).
- **Choose the access you are comfortable with.** **Supervised** keeps provider approvals, **Auto-accept edits** allows supported file edits, and **Full access** runs commands and edits without approval prompts. Claude Code still asks about a few actions its own safety checks or settings protect, and refuses a removal its dangerous-removal check flags.

## Find anything

Press **Ctrl/Cmd+K** to find commands, settings, projects, chats and saved messages. Type at least two characters to search your own messages and the agents' final answers across every unarchived chat, then open a match to jump to its turn. Matches come newest first; choose **Search older messages** to keep going back through your whole history.

<img src="docs/screenshots/inertia-message-search.png" alt="The command palette searching messages and agent answers across projects" />

## Work side by side

Drag a chat onto the workspace to split it. Up to four chats show at once, each with its own project, tools and draft, and up to eight chats can have their own windows. Send one brief to two agents with a [Duo](docs/user/duo.md) and let a third model judge the results, or attach a [watcher](docs/user/watcher.md) that reviews, guards scope or explains a chat as it runs.

<img src="docs/screenshots/inertia-split-workspace.png" alt="Two chats in different projects side by side, each with its own composer and branch" />

## Review before it ships

The **Changes** surface shows every file an agent touched. Mark hunks as reviewed, select lines to ask about them, request a revision or revert them, then commit exactly the paths you choose. The branch menu creates and switches branches and starts chats in an isolated worktree. Pull only fast-forwards, and Inertia never force-pushes. If a turn went wrong, **Revert** restores the project to before it and saves your current edits in a recovery checkpoint first.

<img src="docs/screenshots/inertia-git-workflow.png" alt="The Changes panel with a branch, two changed files, and a hunk under review" />

## Keep the goal in view

The **Goal** surface shows the provider's own objective next to notes that stay in Inertia, so what is shared with the agent and what is local is always explicit. The **Plan** surface renders the agent's plan as a document and marks each step as the provider reports progress.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/inertia-goals.png" alt="The Goal panel with a Codex native goal, local tracking, and the latest plan summary" /></td>
    <td width="50%"><img src="docs/screenshots/inertia-plan.png" alt="The Plan panel with context, steps and checks, two of three steps complete" /></td>
  </tr>
</table>

## Hand tasks to an agent

**Tasks** is a short list with due dates and priorities. Type a task and press Enter to keep it, or Tab to hand it to an agent straight away. **Start** opens a chat with the task as its first message, and the row says what the agent is doing until it is ready for you.

<img src="docs/screenshots/inertia-tasks.png" alt="The Tasks page with an urgent task open and a model, reasoning level and project chosen for hand-off" />

## Everything the chat touched, one panel away

The right panel opens **Changes**, **Files**, **Browser**, **Terminal**, **Attachments**, **Background tasks**, **Usage**, **Goal** or **Plan**, and each chat remembers its own. Browse and edit project files in place, run terminals with tabs and splits, open local development pages for the agent to use, and preview any attachment: zoom with + and −, pan with the arrow keys, reset with 0.

<img src="docs/screenshots/inertia-image-preview.png" alt="An attached screenshot opened in the preview, zoomed to 150 percent" />

## Local by default

History and preferences stay on your computer. Each provider keeps its own sign-in, and API keys and custom backend credentials live in your operating system's credential vault, never in Inertia's database. When an agent needs a credential it asks in a private card, and what you type reaches only an owner-only file the agent can read, never the chat, its history or the logs. Desktop notifications leave out prompt and response text. Diagnostics are a local history you can search, export or clear, and **Report an issue** shows you the exact text before anything reaches GitHub.

Optional [Private Connect](docs/PRIVATE_CONNECT.md) pairs a browser on another device over your Tailscale network while this computer stays online, with Monitor or Collaborate access per device. Its boundaries are in the [security model](docs/PRIVATE_CONNECT_SECURITY.md).

## Make it yours

Choose System, Light or Dark and a colour theme from the theme library, or pick one custom colour per appearance and let Inertia derive readable shades. Set the interface scale from Compact to Large, choose how running work is shown, and turn on a sound or desktop notifications. The [desktop mascot](docs/user/chats-and-agents.md#optional-desktop-mascot) can follow a chat or show just its status while you share your screen.

<img src="docs/screenshots/inertia-light.png" alt="The same workspace in the light theme" />

<details>
<summary><strong>More</strong></summary>

- **Resume at reset.** When a chat stops at a subscription limit, the composer offers **Resume at reset** and **Snooze until reset**; Inertia must be running to resume.
- **Usage and limits.** **Usage** opens one popup with Cost, Tokens and Limits: locally recorded usage across chats and providers, and each account's remaining quota per window with its pace and a countdown to its reset. **Daily work** summarises tokens, runtime and conversations for a day.
- **Import CLI conversations.** Bring a project's Codex or Claude Code history into Inertia from **Settings → Projects**; the chat continues the original session.
- **Chats without a project.** Choose **No project** in the composer to work in a chat folder of its own.
- **Start from a terminal.** Run Inertia with `--new-chat` to open a chat for the current folder, or `--new-chat <path>` for another.
- **Background tasks.** A surface lists the chat's delegated agents and the commands Inertia started, with what each is doing.
- **Prompt presets.** Save reusable prompts and keep per-chat drafts in Scratch prompts; presets never send automatically.
- **Snapshots and reviewed screenshots.** Attach the foreground window with its accessibility context, or on Linux capture, crop, mask and approve a screenshot before it is sent.
- **Discord.** Prepare release notes and a commit preview for a Discord webhook from **Settings → Devices & integrations**.

</details>

## Install

| Platform | Architectures | Package |
| --- | --- | --- |
| macOS | Apple silicon, Intel | DMG or ZIP |
| Windows | x64, ARM64 | Installer |
| Linux | x64, ARM64 | AppImage, with verified in-app updates |

Every release ships `SHA256SUMS.txt`; compare the checksum before opening a package. macOS and Windows builds update manually while code signing is unavailable. Worktree chats need Git 2.36 or newer. The [installation guide](docs/INSTALLING.md) covers Gatekeeper and SmartScreen prompts, the AppImage executable bit and the Canary channel.

## Run from source

Building from source requires **Node.js 22.22.2 or newer in the Node 22 line**.

```sh
npm ci
npm run dev
```

`npm run check` runs quality checks, the test suite and the production build. Desktop interaction tests run with `npm run test:e2e`. See [AGENTS.md](AGENTS.md) for repository conventions and [RELEASING.md](docs/RELEASING.md) for packaging, Stable and Canary channels, signing and updates.

## Help

Start with [Troubleshooting](docs/user/troubleshooting.md), grouped by symptom. If an agent stops responding, refresh it in **Settings → Agents**. For app problems, use **Settings → Help → Diagnostics → Copy support summary**, review it and attach it to a [bug report](https://github.com/eduardtomas1/inertia/issues/new?template=bug_report.yml); avoid sharing raw logs, databases or credentials. If an older Windows update leaves startup blocked by unconfirmed process cleanup, follow the [profile recovery steps](docs/WINDOWS_STARTUP_RECOVERY.md).

[Apache 2.0](LICENSE). Packaged builds include third-party notices and dependency licenses.
