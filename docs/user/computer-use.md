# Computer use

Computer use lets an agent operate the desktop of the computer running Inertia. It can switch between apps, work in dialogs and use the mouse and keyboard. For example, try this with a test project.

> Open the drawing app I’m developing. Draw a line, check the review dialog, then switch to Notes and record what worked. Leave the drawing unsaved.

## Get started

1. Open **Settings → Projects**, choose a project and turn on **Computer use**. It starts off in every project. Changes take effect on the next turn. Existing Codex chats may need a new chat.
2. Hide private windows on every display and pause notifications. Anything visible on a shared display may reach the chat’s provider, including other apps and documents.
3. Choose an access mode in the composer. Say which apps to use, what to do and how to verify the result. To limit sharing, ask the agent to use single-window mode before it starts.

In **Supervised** and **Auto-accept edits**, review the initial request in chat. Check whether it asks for a view or for control, and whether it covers the desktop or a single window. Choose **Allow for this turn** to begin. The sharing panel asks before actions such as submitting a form or pressing a shortcut that can change something. Review the proposed action and choose **Allow once** within 45 seconds or **Stop sharing** to end the session.

In **Full Access**, the agent can use the enabled project’s desktop tools without approval prompts. It can open apps, change files or submit a form immediately. This includes scheduled tasks and delegated chats when both the chat and the turn have Full Access. Only enable this for projects you trust. **Plan** mode permits viewing only, including in Full Access.

## Stop sharing

Select **Stop sharing**, press **Ctrl+Shift+U** on Windows or **Control+Shift+U** on macOS, or turn off Computer use for the project. Switching apps is part of desktop control, so it leaves desktop sharing active. Use Stop before taking over the mouse or keyboard. Stopping cannot undo an action the app already received.

The panel stays on top. Drag its header to move it. When shown, **Ctrl+Shift+Y** allows the displayed action once. Sharing ends when the turn finishes or the computer sleeps or locks. A display layout change ends desktop sharing. Only one chat can use the computer at a time.

In Full Access, desktop sharing ends after five minutes without a tool call. In other modes, desktop sharing lasts up to five minutes or 120 calls. Single-window sharing lasts up to five minutes or 60 calls in any mode.

## What the agent can see and do

- Inertia lists open apps and displays. The agent can inspect a specific app’s windows, switch to a window by process ID and title, use the system launcher, or inspect a different display.
- Vision models receive a screenshot of one display at a time. Inertia masks recognized protected windows and detected editable and sensitive fields in the active app. Masking is limited by the app and operating system. Keep private information out of view. Leave credentials and security prompts to a person.
- The agent can click, double-click, right-click, hover, drag, scroll, type or press a shortcut. It can also use named accessibility controls to activate buttons, replace field values or reveal an item. Text-only connections receive control labels and positions. Custom-drawn apps can lack these labels.
- Each input uses the latest observation once. Observations expire after 90 seconds. If an app changes unexpectedly or a result is uncertain, check the app before trying the action again.
- In **single-window mode**, the agent stays inside one window. In supervised chats, bring the window to the front and choose **Share window**. This mode uses accessibility controls, limits keyboard actions to Tab, Shift+Tab, Enter and Space, and ends on focus loss.
- Tool results go to the chat’s provider without creating chat attachments. The provider may retain these results. On macOS, Inertia removes the temporary file used for single-window capture after reading it.

## Availability

Computer use is available on Windows and macOS through Inertia’s provider tool bridge for Codex, Claude, Cursor, Kimi, OpenCode, Antigravity ACP, Grok and Pi. Image support depends on the model and connection. Cursor SDK receives text and controls only. Use Cursor ACP with a vision model for screenshots. Legacy Antigravity CLI and connections without the tool bridge cannot use these tools.

On macOS, allow Inertia in **System Settings → Privacy & Security → Accessibility**. Screenshots also require **Screen & System Audio Recording**. Operating system permissions still apply in Full Access.

Linux does not offer computer use. Inertia’s built-in Browser and manual snapshots keep their own settings.
