# Inertia user guide

Inertia is a calm desktop workspace for building with coding agents. It keeps agent conversations, project files, Git review and terminals in one local workspace, and works with the accounts you already have for **Codex, Claude, Cursor, Antigravity, Grok, Kimi Code and OpenCode**.

## Start here

| Guide | What it covers |
|---|---|
| **[Getting started](getting-started.md)** | Install Inertia, add a project and connect your first agent. |
| **[Chats and agents](chats-and-agents.md)** | Prompts with context, models and access modes, and keeping work organized. |
| **[Working side by side](working-side-by-side.md)** | Split view and separate chat windows. |
| **[Duo](duo.md)** | One brief for two agents, with an optional third-model comparison. |
| **[Watcher](watcher.md)** | A second agent, read-only by default, that follows a chat and keeps its findings in a side dock. |
| **[AutoCAD and SketchUp](cad.md)** | Let agents read your open drawings and models and apply edits you approve in the CAD app. |
| **[Files](files.md)** | Browse, preview and edit project files, search names and contents, and send selected lines to a chat. |
| **[Review and ship](review-and-ship.md)** | Diffs, hunk review, commits, branches and pull requests. |
| **[Tasks](tasks.md)** | A local to-do list with due dates and priorities that you can hand to an agent. |
| **[Terminal](terminal.md)** | Terminal tabs and splits, the dock, provider chat resume and project actions. |
| **[Usage and limits](usage-and-limits.md)** | Recorded usage and each account's remaining quota. |
| **[Keyboard shortcuts](keyboard-shortcuts.md)** | Everything you can do from the keyboard. |
| **[Troubleshooting](troubleshooting.md)** | Fixes, grouped by what you see. |
| **[FAQ](faq.md)** | Short answers to common questions. |

## Common questions

### Does Inertia send my code to its own cloud?

No. History and preferences stay on your computer, and each provider keeps its own sign-in. See the [FAQ](faq.md).

### Which agents can I use?

Codex, Claude, Cursor, Antigravity, Grok, Kimi Code and OpenCode. Connect them in **Settings → Agents**. See [Getting started](getting-started.md#connect-an-agent).

### Can I use API credits instead of a subscription?

Yes. Add an Anthropic or OpenAI API key in **Settings → Agents → Accounts and API keys**, then choose its route in the model chooser. See [Accounts and API keys](getting-started.md#accounts-and-api-keys).

### Can I work on two things at once?

Yes. Open two chats in [split view](working-side-by-side.md), move a chat into its own window, or launch a [Duo](duo.md).

### Can a second agent check the work while it happens?

Yes. Choose **Add a watcher…** from the chat's actions. Any agent can follow the work in a side dock. By default, the [watcher](watcher.md) is read-only and you choose which findings to send. To let the main agent use feedback before it finishes, choose **Live** under **Send findings**. For an existing watcher, choose [**More watcher actions → Send live feedback**](watcher.md#send-findings-automatically).

### Can I check on my agents from my phone?

Yes, with [Private Connect](../PRIVATE_CONNECT.md), which gives scoped access from another device over Tailscale while the desktop stays online.

### Is there help inside the app?

Yes. Choose **Help**, the question-mark button in the sidebar footer, or search for **Open help** with ⌘K (Ctrl+K elsewhere). It groups the app's features by topic, shows your current shortcuts, and links to the matching settings.

### How do I see the welcome guide again?

Open **Settings → Help** and choose **Show welcome guide**.

## Reference

- [Install Inertia](../INSTALLING.md)
- [Git workflows](../GIT_WORKFLOWS.md)
- [Provider usage limits](../USAGE_LIMITS.md)
- [Snapshots and compaction receipts](../SNAPSHOTS_AND_COMPACTION.md)
- [Inertia Agent Browser](../AGENT_BROWSER.md)
- [Computer use](computer-use.md)
- [Private Connect](../PRIVATE_CONNECT.md) and its [security model](../PRIVATE_CONNECT_SECURITY.md)
- [Issue reporting](../ISSUE_REPORTING.md)

### Can I choose my own theme colors?

In **Settings → Appearance → Theme → Custom colours**, choose separate light and dark colors with the color picker or hex field. Press Enter or leave the hex field to apply it; Escape cancels an edit. Inertia adapts the color into readable surfaces and accents. **System** switches between your saved colors with your operating system. **Reset** returns that appearance to its previous preset; choosing a theme card replaces both custom colors.
