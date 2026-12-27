import type { AppShortcutAction } from "@shared/keybindings";

import type { SettingsSection } from "../../lib/settingsTarget";
import type { GuideTopicId } from "./guideTopics";

export const HELP_COMMANDS = [
  "add-project",
  "search",
  "usage",
  "daily-work",
  "tasks",
  "library",
  "welcome-guide",
  "whats-new",
] as const;

export type HelpCommand = typeof HELP_COMMANDS[number];

export type HelpJump =
  | { label: string; command: HelpCommand }
  | { label: string; settings: SettingsSection };

export interface HelpEntry {
  name: string;
  detail: string;
  shortcut?: AppShortcutAction;
  jump?: string;
  anchor?: string;
}

export interface HelpTopic {
  id: string;
  title: string;
  summary: string;
  demo?: GuideTopicId;
  entries: readonly HelpEntry[];
  jumps: readonly HelpJump[];
}

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "start",
    title: "Getting started",
    summary: "Add a project, connect an agent and start a chat.",
    entries: [
      {
        name: "Add a project",
        detail: "Open a local folder or clone a repository from an HTTPS or SSH Git URL. Use Add project in the sidebar or the command palette.",
        jump: "Add a project",
      },
      {
        name: "Projects and repositories",
        detail: "A project is a directory on this computer. When it is inside a Git repository, Changes, branches, commits and worktrees use that repository; a project outside Git still works for chats. Each chat belongs to one project.",
      },
      {
        name: "Remove a project",
        detail: "Remove project, under Danger zone in Settings → Projects, removes the project and its chats from Inertia. Files on disk stay as they are.",
        jump: "Open Settings → Projects",
      },
      {
        name: "Connect an agent",
        detail: "Inertia uses the accounts you already have with Codex, Claude, Cursor, Antigravity, Kimi Code and OpenCode. Each provider keeps its own sign-in. Connect or refresh one in Settings → Agents.",
        jump: "Open Settings → Agents",
      },
      {
        name: "Start a chat",
        detail: "Choose New chat in the sidebar, then describe the task in the composer.",
        shortcut: "new-chat",
      },
      {
        name: "Start a chat from a terminal",
        detail: "Run Inertia with --new-chat to open a new chat for the current folder, or --new-chat followed by a path for another folder. The chat opens in the deepest existing project that contains the folder; any other folder is added as a project first. It works on a first launch and when Inertia is already running. Started from a terminal on Linux or macOS, the installed app relaunches itself in the background so the terminal is free at once; add --foreground to keep it attached. Extracted AppImages, development builds and app update candidates stay attached to the terminal.",
      },
      {
        name: "Chats without a project",
        detail: "Choose No project from the composer's Project button, or Start without a project in the command palette. The chat works in its own chat folder, is listed in the sidebar as Chat folder and keeps that folder when it is deleted.",
      },
      {
        name: "Import CLI conversations",
        detail: "Choose a project in Settings → Projects, then Import conversations… to bring in its Codex or Claude Code history. The chat continues the original CLI session, so close that session in your terminal first. Archived Codex sessions continue in a new session with the imported messages as context.",
        jump: "Open Settings → Projects",
        anchor: "project-cli-import",
      },
      {
        name: "Access modes",
        detail: "Supervised keeps provider approvals, Auto-accept edits allows supported file edits, and Full access runs commands and edits without approval prompts, though Claude Code still asks about a few actions its safety checks protect. Choose Full access only for a workspace and task you trust.",
      },
      {
        name: "Welcome guide",
        detail: "Replay the first-run tour at any time.",
        jump: "Show welcome guide",
      },
      {
        name: "What’s new",
        detail: "A short tour of the latest release, with a link to the full release notes.",
        jump: "Show what’s new",
      },
    ],
    jumps: [
      { label: "Add a project", command: "add-project" },
      { label: "Open Settings → Agents", settings: "agents" },
      { label: "Open Settings → Projects", settings: "projects" },
      { label: "Show welcome guide", command: "welcome-guide" },
      { label: "Show what’s new", command: "whats-new" },
    ],
  },
  {
    id: "chat",
    title: "Chat and composer",
    summary: "Give the agent context, choose how it works and keep follow-ups moving.",
    entries: [
      {
        name: "Attachments",
        detail: "Attach images, PDFs, text, Markdown, CSV, JSON and spreadsheets with the paperclip, or drop them on the composer: up to 100 files, 50 MiB each. Credential and key files (.env, .pem, .key) are refused.",
      },
      {
        name: "Large files and pasted text",
        detail: "Text pasted at 32 KiB becomes a file; Shift-paste keeps it inline. Images are resized to 10 MiB each (80 MiB combined), and agents receive file paths and read the contents as needed.",
      },
      {
        name: "Mentions and skills",
        detail: "Type @ to reference a project file or another chat, including this chat's earlier messages. Type $ and part of a name to insert a provider skill.",
      },
      {
        name: "Chat commands",
        detail: "Type / for commands: /plan and /build switch the work mode, /goal views or sets the chat's goal, /compact compacts the provider context and /resume resumes a provider chat from this folder.",
      },
      {
        name: "Follow-ups",
        detail: "While an agent works, Enter sends a follow-up and Tab queues it for the next turn. A follow-up that arrives as the turn ends is queued instead. Agents that cannot take a message mid-turn offer Stop and send. Send now sends a queued message right away.",
      },
      {
        name: "Model, reasoning and mode",
        detail: "Choose the model, reasoning level, response speed, work mode and access from the composer. In Plan mode the agent inspects and proposes steps first.",
      },
      {
        name: "Prompt presets",
        detail: "Save reusable prompts in Prompt presets and keep drafts for this chat in Scratch prompts. Presets never send automatically.",
      },
      {
        name: "Accounts and API keys",
        detail: "Sign in with a provider account, or add an Anthropic or OpenAI API key in Settings → Agents → Accounts and API keys to use your API credits. Each chat uses the route you choose in the model chooser. Keys are stored in the system credential vault. Custom backends route a chat through your own compatible endpoint.",
        jump: "Open Settings → Agents",
      },
      {
        name: "Provider sessions",
        detail: "Choosing another provider keeps the chat: the next message starts a new session on that provider with this chat's earlier messages as context, and the timeline marks the switch with a Context handoff divider. If the provider can no longer open the saved session, the turn restarts once in a new one and shows a New provider session note.",
      },
    ],
    jumps: [
      { label: "Open Settings → Agents", settings: "agents" },
    ],
  },
  {
    id: "work",
    title: "Following work",
    summary: "Keep track of every running chat without watching each one.",
    demo: "work",
    entries: [
      {
        name: "Work list",
        detail: "The sidebar lists your chats under Needs you, Idle and Working. A dot marks a chat that waits on you, has finished unread or is working, and a chat that waits on you shows the command or the question under its title.",
      },
      {
        name: "Organize chats",
        detail: "Right-click a chat, or focus it and press Shift+F10, to pin, snooze, settle, rename, archive or open it in another window.",
      },
      {
        name: "Select several chats",
        detail: "⌘-click chats in the sidebar on macOS, or Ctrl-click them elsewhere, to act on them together; Shift-click takes a range. Right-click one of them for their actions, or drag it to move them all. Escape clears the selection.",
      },
      {
        name: "Chat groups",
        detail: "A group keeps related chats under one heading in the sidebar. Right-click a chat and choose Add to group, or drag it onto a group; drag it out to remove it. Choose the heading to fold the group, or right-click it to act on every chat in it.",
      },
      {
        name: "Profiles",
        detail: "A profile is a named set of projects. The round buttons at the bottom of the sidebar switch between them, and the sidebar, Tasks and Schedules then show only that work. New profile adds one; right-click a profile to edit it.",
      },
      {
        name: "Plan, goal and subagents",
        detail: "The Plan and Goal surfaces show what the provider reports. Delegated agents appear in the transcript and in the Background tasks surface.",
      },
      {
        name: "Background tasks",
        detail: "Background tasks in the right panel lists the chat's delegated agents and the commands Inertia started, with what each is doing and the tokens it reports. A turn with agents shows one row, such as 3 subagents; expand it to open an agent's task.",
      },
      {
        name: "Daily work",
        detail: "Daily work in the sidebar summarizes processed tokens, agent runtime and conversations for a day.",
        jump: "Open Daily work",
      },
      {
        name: "Notifications and mascot",
        detail: "Turn on desktop notifications or the desktop mascot in Settings → Notifications. Notifications leave out prompt and response text.",
        jump: "Open Settings → Notifications",
      },
      {
        name: "Sound when a task ends",
        detail: "Turn it on in Settings → Notifications to play a short sound when an agent finishes or stops with an error. Choose a built-in sound or import your own, and setting Play sound to After tasks longer than a chosen time keeps quick questions quiet.",
        jump: "Open Settings → Notifications",
      },
    ],
    jumps: [
      { label: "Open Daily work", command: "daily-work" },
      { label: "Open Settings → Notifications", settings: "notifications" },
    ],
  },
  {
    id: "tasks",
    title: "Tasks",
    summary: "Keep a short list and hand items to an agent.",
    entries: [
      {
        name: "Add a task",
        detail: "Type in the add row and press Enter. Press Tab instead to hand it to an agent straight away.",
        shortcut: "tasks",
        jump: "Open Tasks",
      },
      {
        name: "Due dates and times",
        detail: "Choose Today, Tomorrow or Next week, or pick any day and add a time. Overdue tasks turn red and move to the top.",
      },
      {
        name: "Hand a task to an agent",
        detail: "Start opens a chat with the task as its first message and keeps you in Tasks. The row says what the agent is doing; Ready for you means it finished and is waiting for you to mark the task done.",
      },
      {
        name: "Keyboard",
        detail: "Arrows move between tasks, Space marks done, Enter opens the details, F2 renames, Delete removes with undo. Cmd/Ctrl+Enter starts the hand-off.",
      },
      {
        name: "Limits",
        detail: "Up to 200 open tasks. The last 200 done tasks are kept; Clear done removes them.",
      },
    ],
    jumps: [
      { label: "Open Tasks", command: "tasks" },
    ],
  },
  {
    id: "library",
    title: "Library",
    summary: "Keep the answers and pages worth returning to.",
    entries: [
      {
        name: "What it keeps",
        detail: "Saved answers you choose to keep, and every page an agent has shown you. Open it from Library in the sidebar or the command palette.",
        jump: "Open Library",
      },
      {
        name: "Save an answer",
        detail: "Choose the bookmark beside Copy under a finished reply. It goes to the category you used last, and the menu that opens lets you move it, start a new category or remove it again.",
      },
      {
        name: "Categories",
        detail: "Make categories in the Library or while saving. Rename or delete one from its … menu; deleting a category moves its answers to Unsorted.",
      },
      {
        name: "Back to the answer",
        detail: "Opening a saved answer returns you to its chat and lands on that reply, even far back in a long history or in a chat open in its own window. An archived chat is restored first.",
      },
      {
        name: "Pages",
        detail: "The Pages tab lists the visual pages agents drew for you. Open one full size, then Go to answer to read the turn it came from.",
      },
    ],
    jumps: [
      { label: "Open Library", command: "library" },
    ],
  },
  {
    id: "tools",
    title: "Workspace tools",
    summary: "Open files, terminals and a browser next to the chat.",
    entries: [
      {
        name: "Surfaces",
        detail: "Open the right panel and choose Changes, Files, Browser, Terminal, Attachments, Background tasks, Usage, Goal or Plan. The shortcut opens the surface chooser, where each surface has a letter, and Search everything lists them too. Each chat remembers its own surfaces.",
        shortcut: "open-surface",
      },
      {
        name: "Terminal",
        detail: "Run commands in the project with tabs and splits, in the panel or docked under the chat.",
        shortcut: "toggle-terminal",
      },
      {
        name: "Files",
        detail: "Browse project files, preview Markdown and edit a file in place.",
      },
      {
        name: "Browser",
        detail: "Open local development pages for the selected chat. Supported agents can use the same pages, and Evidence keeps a local record of what happened.",
      },
      {
        name: "Attachment previews",
        detail: "The Attachments surface shows the files sent in this chat; choose one to preview it. Zoom an image with + and -, drag or use the arrow keys to pan, and press 0 to reset.",
      },
      {
        name: "Project navigation",
        detail: "Show or hide the sidebar.",
        shortcut: "toggle-sidebar",
      },
    ],
    jumps: [],
  },
  {
    id: "multi",
    title: "Side by side",
    summary: "Work on several chats at once.",
    demo: "split",
    entries: [
      {
        name: "Split view",
        detail: "Drag a chat from the sidebar onto the workspace, or choose Add this chat to split view in its actions. Up to four chats show at once, each with its own project, tools and draft.",
      },
      {
        name: "Chat windows",
        detail: "Choose Open chat in new window in a chat's actions. Up to eight chats can have their own windows.",
      },
      {
        name: "Duo",
        detail: "New duo in the sidebar sends one brief to two chats, A and B. Turn on Add an independent judge to have a third model compare them when both finish.",
      },
      {
        name: "Watcher",
        detail: "Choose Add a watcher… in a chat's actions to attach a read-only Reviewer, Scope guard or Explainer. It follows the chat as it works, keeps its findings in a dock beside it and sends a note when you choose Send, or on its own once you turn on automatic sending.",
      },
    ],
    jumps: [],
  },
  {
    id: "git",
    title: "Review and ship",
    summary: "Check an agent's work before it leaves your computer.",
    demo: "ship",
    entries: [
      {
        name: "Changes",
        detail: "Review changed files, mark hunks and files as reviewed, and select lines to ask about them, request a revision or revert them. N and P move between hunks.",
      },
      {
        name: "Commit and push",
        detail: "Commit from the Git button in the header, choosing exactly which paths to include, then push. Pull only fast-forwards, and Inertia never force-pushes.",
      },
      {
        name: "Branches and worktrees",
        detail: "The branch menu searches, creates and switches branches, and starts chats on a branch or in an isolated worktree.",
      },
      {
        name: "Pull requests",
        detail: "Open a pull request from the Git menu; on GitHub it uses your local GitHub CLI sign-in. Confidence in the Changes surface checks it before you merge.",
      },
      {
        name: "Checkpoints",
        detail: "Revert on a turn restores the project to before that turn and saves current edits in a recovery checkpoint first. When saving a checkpoint fails, the turn's request row says so and gives the reason, shown on hover and read by screen readers.",
      },
    ],
    jumps: [
      { label: "Open Settings → Chats", settings: "chats" },
    ],
  },
  {
    id: "search",
    title: "Search and history",
    summary: "Find earlier work across projects and chats.",
    entries: [
      {
        name: "Search everything",
        detail: "Find commands, settings, projects, chats and saved messages. Type at least two characters to search your messages and final answers across unarchived chats.",
        shortcut: "search",
        jump: "Open search",
      },
      {
        name: "Earlier messages",
        detail: "Long chats open with recent history. Choose Load earlier messages at the top of the transcript, and Jump to latest to follow new content again.",
      },
      {
        name: "Archive",
        detail: "Archive thread hides a chat and keeps its data. Restore it from Settings → Data.",
        jump: "Open Settings → Data",
      },
    ],
    jumps: [
      { label: "Open search", command: "search" },
      { label: "Open Settings → Data", settings: "data" },
    ],
  },
  {
    id: "usage",
    title: "Usage and limits",
    summary: "See what you used and how much quota is left.",
    demo: "limits",
    entries: [
      {
        name: "Cost and Tokens",
        detail: "Usage in the sidebar opens one popup with Cost, Tokens and Limits, on the tab you used last. Cost and Tokens show locally recorded usage across chats and providers for the period and providers you pick in its header; Cost is an estimate at public API list prices, not a bill. Press C, T or L to switch.",
        jump: "Open Usage",
      },
      {
        name: "Limits",
        detail: "On the Limits tab (press L), each provider shows a card for every reported window: the percentage left, a bar whose hatched part is what the next reset restores, a line for an even pace and a countdown to the reset. Several equivalent accounts sit side by side in the same bar; select one for its details and banked resets. A window whose reset has passed shows Reset due until the provider reports new quota; Codex and Claude are checked again a few seconds after the reset, even during a running turn. Refresh limits asks the providers right away.",
        jump: "Open Usage",
      },
      {
        name: "Resume at reset",
        detail: "When a chat stops at a subscription limit, the sidebar lists it under Needs you and the composer offers Resume at reset and Snooze until reset. Continue with another model opens the model chooser to carry the chat to another provider. Inertia must be running to resume. If the provider has not reported new quota within an hour of the reset, or Inertia was closed at the time, nothing is sent and Resume now waits for you.",
      },
      {
        name: "In the composer",
        detail: "The usage indicator shows the context window and the selected account's quota.",
      },
    ],
    jumps: [
      { label: "Open Usage", command: "usage" },
    ],
  },
  {
    id: "connect",
    title: "Snapshots and devices",
    summary: "Capture other windows and reach Inertia from another device.",
    entries: [
      {
        name: "Snapshots",
        detail: "Turn on Window snapshots in Settings → Devices & integrations to attach a screenshot of the foreground window with its accessibility context. Choose its shortcut in Settings → Keyboard.",
        jump: "Open Settings → Devices & integrations",
      },
      {
        name: "Reviewed screenshots",
        detail: "On Linux, Take reviewed screenshot beside the attachment button captures a window or screen. Crop it and mask sensitive areas, then approve it before it is attached.",
      },
      {
        name: "Private Connect",
        detail: "Settings → Devices & integrations pairs a browser on another device over your Tailscale network while this computer stays online. Each paired device gets Monitor or Collaborate access.",
        jump: "Open Settings → Devices & integrations",
      },
      {
        name: "Discord",
        detail: "Settings → Devices & integrations prepares release notes and a commit preview to post to a Discord webhook.",
      },
    ],
    jumps: [
      { label: "Open Settings → Devices & integrations", settings: "devices" },
    ],
  },
  {
    id: "appearance",
    title: "Appearance",
    summary: "Make the workspace comfortable to read.",
    entries: [
      {
        name: "Themes",
        detail: "Choose System, Light or Dark and a colour theme from the theme library in Settings → Appearance.",
        jump: "Open Settings → Appearance",
      },
      {
        name: "Custom colours",
        detail: "Under Custom colours in Settings → Appearance, pick one colour for the light appearance and one for dark. Inertia adapts the shades to keep the workbench readable, and Reset returns that appearance to its previous preset.",
        jump: "Open Settings → Appearance",
      },
      {
        name: "Interface scale",
        detail: "Choose Compact, Default, Comfortable or Large.",
        jump: "Open Settings → Appearance",
      },
      {
        name: "Working indicator",
        detail: "Choose how running work is shown in the Work list and above the message box.",
        jump: "Open Settings → Appearance",
      },
    ],
    jumps: [
      { label: "Open Settings → Appearance", settings: "appearance" },
    ],
  },
  {
    id: "keys",
    title: "Keyboard",
    summary: "Common actions without the mouse. On macOS the modifier is ⌘; elsewhere it is Ctrl.",
    demo: "keys",
    entries: [
      {
        name: "Search everything",
        detail: "Open the command palette.",
        shortcut: "search",
        jump: "Open Settings → Keyboard",
      },
      {
        name: "New chat",
        detail: "Start a chat in the current project.",
        shortcut: "new-chat",
        jump: "Open Settings → Keyboard",
      },
      {
        name: "Project navigation",
        detail: "Show or hide the sidebar.",
        shortcut: "toggle-sidebar",
        jump: "Open Settings → Keyboard",
      },
      {
        name: "Terminal",
        detail: "Show or hide the terminal.",
        shortcut: "toggle-terminal",
        jump: "Open Settings → Keyboard",
      },
      {
        name: "Tasks",
        detail: "Open Tasks with the cursor in the add row.",
        shortcut: "tasks",
        jump: "Open Settings → Keyboard",
      },
      {
        name: "Open a surface",
        detail: "Open the surface chooser for this chat, then press a surface's letter on its own, without ⌘ or Ctrl, such as D for Changes or T for Terminal.",
        shortcut: "open-surface",
        jump: "Open Settings → Keyboard",
      },
      { name: "Settings", detail: "⌘, on macOS or Ctrl+, elsewhere opens and closes Settings. It opens on a list of categories, each with its current value. / moves to Search settings, which finds a setting by name; ↑, ↓ and Enter open it. Escape clears the search, returns from a category to the list, then leaves Settings." },
      {
        name: "Chats and transcript",
        detail: "Shift+F10 opens a focused chat's actions, Shift+Space selects it, and Alt+↑ and Alt+↓ move it within its group. In the transcript, Alt+↑ and Alt+↓ move between turns.",
      },
      {
        name: "Profiles",
        detail: "⌃1 to ⌃9 on macOS or Alt+1 to Alt+9 elsewhere switch profiles in the order of their buttons. The first shows all projects. ⌘⌥← and ⌘⌥→ on macOS, Ctrl+Alt+← and → on Windows or Alt+← and → on Linux go to the previous or next one.",
      },
      {
        name: "Composer",
        detail: "Enter sends and Shift+Enter adds a line. ↑ and ↓ at the start or end of the draft recall earlier prompts.",
      },
    ],
    jumps: [
      { label: "Open Settings → Keyboard", settings: "keyboard" },
    ],
  },
  {
    id: "support",
    title: "Troubleshooting",
    summary: "Fix common problems and tell us about the rest.",
    entries: [
      {
        name: "An agent stops responding",
        detail: "Refresh it in Settings → Agents. Details under the provider show what is ready and what needs setup.",
      },
      {
        name: "Diagnostics",
        detail: "Settings → Help keeps a local history of app events and incidents that you can search, filter, export or clear. Capture can be turned off there.",
        jump: "Open Settings → Help",
        anchor: "diagnostics-incidents",
      },
      {
        name: "Reading an incident",
        detail: "Each incident names its source, its level (Info, Warning or Error) and its outcome: Failed, Outcome unknown, Recovered, Not started, Observing or Observation ended. Outcome unknown means Inertia could not tell whether the operation took effect, so check before repeating it. Exit code and HTTP status appear when the failure reported one.",
      },
      {
        name: "What exports leave out",
        detail: "Copy incident, Export… and Report this incident share one record that leaves out project, chat and request identifiers, names, paths, URLs, credentials and all prompt and provider text. Events stay on this device for 7 days and are never uploaded automatically.",
      },
      {
        name: "Report an issue",
        detail: "Report an issue in Settings → Help drafts a report. You review the exact text before anything is submitted to GitHub.",
        jump: "Open Settings → Help",
        anchor: "report-issue",
      },
      {
        name: "Before anything is published",
        detail: "Preview issue builds the public issue from your description, the app version, OS and install kind and, while Attach diagnostics is on, the last 24 hours of diagnostics with names and paths removed. Paths, URLs, email addresses and credentials it recognizes are replaced. Edit the title and body freely: Create on GitHub publishes exactly what you see with your GitHub CLI sign-in, while Copy and Open GitHub manually send nothing.",
      },
      {
        name: "Report this incident",
        detail: "Report this incident, on an incident under Diagnostics, starts Report an issue from that incident's record. You still edit, preview and confirm the issue.",
      },
      {
        name: "Help buttons",
        detail: "The ? button on Duo, Split view, Changes, Report an issue, Projects and Diagnostics shows a short demo of that feature. Choose where they appear under Help buttons in Settings → Help.",
        jump: "Open Settings → Help",
        anchor: "help-buttons",
      },
      {
        name: "Support summary",
        detail: "Copy support summary, under Diagnostics in Settings → Help, copies a bounded summary to attach to a bug report.",
        jump: "Open Settings → Help",
        anchor: "runtime-diagnostics",
      },
      {
        name: "Updates",
        detail: "The update button in the sidebar footer and Settings → Help check for, download and install updates. Canary builds run as a separate app and can prepare a rollback.",
      },
    ],
    jumps: [
      { label: "Open Settings → Help", settings: "help" },
    ],
  },
];
