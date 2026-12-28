# Computer use

Computer use lets an agent operate the desktop of the computer running Inertia. It can switch between apps, work in dialogs and use the mouse and keyboard. For example, try this with a test project.

> Open the drawing app I’m developing. Draw a line, check the review dialog, then switch to Notes and record what worked. Leave the drawing unsaved.

## Get started

1. Open **Settings → Projects**, choose a project and turn on **Computer use**. It starts off in every project. Changes take effect on the next turn. Existing Codex chats may need a new chat.
2. Hide private windows on every display and pause notifications. Anything visible on a shared display may reach the chat’s provider, including other apps and documents.
3. Choose an access mode in the composer. Say which apps to use, what to do and how to verify the result. To limit sharing, ask the agent to use single-window mode before it starts.

In **Supervised** and **Auto-accept edits**, review the initial request in chat. Check whether it asks for a view or for control, and whether it covers the desktop or a single window. The sharing panel asks before actions such as submitting a form or pressing a shortcut that can change something. Choose **Allow once** for that action or **Stop sharing** to end the session.

In **Full Access**, the agent can use the enabled project’s desktop tools without approval prompts. It can open apps, change files or submit a form immediately. Only enable this for projects you trust. **Plan** mode permits viewing only, including in Full Access.

## Stop sharing

Select **Stop sharing**, press **Ctrl+Shift+U** on Windows or **Control+Shift+U** on macOS, or turn off Computer use for the project. Switching apps is part of desktop control, so it leaves desktop sharing active. Use Stop before taking over the mouse or keyboard. Stopping cannot undo an action the app already received.

The panel stays on top. Drag its header to move it. When shown, **Ctrl+Shift+Y** allows the displayed action once. Sharing ends when the turn finishes, the computer sleeps or locks, or five minutes pass. A display layout change ends desktop sharing.

## What the agent can see and do

- Inertia lists open apps and displays. The agent can inspect a specific app’s windows, switch to a window by process ID and title, use the system launcher, or inspect a different display.
- Vision models receive a screenshot of one display at a time. Inertia masks recognized protected windows and detected editable and sensitive fields in the active app. Masking is limited by the app and operating system. Keep private information out of view. Leave credentials and security prompts to a person.
- The agent can click, double-click, right-click, hover, drag, scroll, type or press a shortcut. It can also use named accessibility controls to activate buttons, replace field values or reveal an item. Text-only connections receive control labels and positions. Custom-drawn apps can lack these labels.
- Each input uses the latest observation once. If an app changes unexpectedly or a result is uncertain, check the app before trying the action again. A desktop session permits up to 120 calls.
- In **single-window mode**, the agent stays inside one window. In supervised chats, bring the window to the front and choose **Share window**. This mode uses accessibility controls, limits keyboard actions to Tab, Shift+Tab, Enter and Space, and ends on focus loss or after 60 calls.
- Tool results go to the chat’s provider without creating chat attachments. The provider may retain these results. On macOS, Inertia removes the temporary file used for single-window capture after reading it.

## Availability

Computer use is available on Windows and macOS through Inertia’s provider tool bridge. Image support depends on the model and connection. On macOS, allow Inertia in **System Settings → Privacy & Security → Accessibility**. Screenshots also require **Screen & System Audio Recording**. Operating system permissions still apply in Full Access.

Linux does not offer computer use. Inertia’s built-in Browser and manual snapshots keep their own settings.
