# Review and ship

Inertia keeps review next to the chat, so you can check an agent's work before it leaves your computer.

## Review changes

- The **Changes** panel shows the changed files on the current branch. Mark hunks as reviewed as you go.
- Select code to ask the agent about it.
- The panel can also target a nested repository inside the project.

Diffs are syntax-highlighted by file type, and when a few lines are replaced one-for-one the changed words are emphasized. Use **Unified | Split** in the panel toolbar to read old and new code side by side; each chat remembers its choice. Split view needs a panel at least 720 pixels wide and shows unified below that. Selecting lines, review marks and **N** / **P** hunk navigation work the same in both views. Very large diffs (more than 4,000 lines, or lines over 2,000 characters) are shown as plain text to stay responsive.

## Review with a team

In **Changes**, open the repository's **More actions** menu and choose **Review with team…**. Save up to six reviewers per team. Each group has a role, provider, model, effort and count. Choose working changes, the latest commit or a comparison branch.

For example, if your connected OpenCode catalog offers Claude Opus 5.6 and Gemini 4 Neon with High effort, add one group for each model and set both counts to three. If either choice becomes unavailable before launch, Inertia stops the whole team so you can update it.

Check **Files shared with reviewers** before starting. Working changes include untracked files. Each reviewer receives the same diff through the selected provider, which can incur usage charges. Remove private data first. Inertia requires a complete text diff of at most 100 files and 128 KiB and disables tools for these reviews.

Open **Original reports** to see who found each issue. Select findings and choose **Draft fixes for this chat** to add them to the composer. You decide when to send. If the diff has changed, review it again first.

If Inertia cannot confirm that a reviewer stopped, it discards that reviewer's findings and keeps its slot reserved until cleanup is confirmed. If the slot stays blocked, restart Inertia. Interrupted reviews never restart automatically.

## Commit and push

- The **Git** menu shows the branch, upstream, incoming and outgoing counts and changed-file totals. Its primary button follows the next available step: review a commit, pull incoming commits, or push.
- Commits include only the paths you choose.
- Write a multi-line commit message (subject, blank line, details; Cmd/Ctrl+Enter commits) or click **Draft message** to fill one from the chat's review summary or the selected files. In **Changes**, **Stage** / **Unstage** a file from its row or context menu, or use **Stage all** / **Unstage all**; your working-tree files are never changed.
- **Pull** only fast-forwards, and needs a clean checkout. Inertia never auto-stashes, rebases or force-pushes.
- **Fetch** refreshes remote branches without touching local files.
- **History…** in the Git menu lists the branch's commits (load more as you go) and shows each commit's files and diff; **Blame** in the Files preview shows who last changed each line. Both are read-only.

## Branches and worktrees

The **branch menu** searches local and remote branches, shows which are checked out in another worktree, creates branches and starts chats in an isolated worktree.

- **Worktrees:** Settings → Projects → Worktrees lists every worktree of the project's repository with its branch, chat and clean state. Remove deletes only a clean worktree Inertia created for a chat that is not running, and deletes its branch only when it is already merged; Prune clears records of worktrees whose folders are gone.

### Prepare a new worktree

Setup is off by default. In **Project settings**, choose a saved action under **Set up new worktrees**. Review the executable and arguments before trusting it. A trusted command can run code from the checkout. Agent-created worktrees require a separate opt-in for Full access agents in Build mode.

If setup stops or fails, Inertia keeps the chat and checkout. Check what already ran before choosing **Retry** or **Continue without setup**. If the command changed, approve it in settings and choose **Review updated setup** in the paused chat. Confirm that any remaining processes have stopped before continuing.

Resolving setup releases messages that were queued for this worktree, including the first prompt of a task you started. Unsent drafts stay in the composer. For a paused Duo, resolve both chats, then reopen **New duo** in the same window before sending anything. Restarting Inertia never reruns a setup command.

## Pull requests

Open a pull request from the Git menu, and check its readiness before merging.

Choose **Insert template** to use the base branch’s pull request template. **Add evidence** accepts links to hosted screenshots and recordings, along with before and after measurements. Inertia does not upload local files.

Use **Check revision** to compare the published commits, then **Preview** to read the outgoing Markdown. If either branch has moved, **Keep** labels the evidence with its original revisions. **Remove evidence** lets you replace it with results from the current revision.

In **Confidence**, choose **Follow this PR** to link the pull request to the chat. The first check establishes a baseline. New required check failures, requested changes, unresolved review threads and merge conflicts appear in **Needs you**.

Choose **View evidence** to inspect a blocker or **Draft request** to add it to the composer for editing. Nothing is sent automatically. Use the pull request menu in chat details to **Refresh** or **Stop following**. Archiving the chat removes the link.

For every detail and guarantee, see [Git workflows](../GIT_WORKFLOWS.md).
